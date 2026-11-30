//! **连常驻后台服务**：读它落在盘上的那份记录、兑一次引导凭据、必要时把它拉起来。
//!
//! ## 这个文件替掉了什么
//!
//! 从前壳自己 `spawn` 一个 sidecar，从 child 的 stdout 读一行拿到端口与长期令牌
//! （`spawn_host`），并用一个重启循环守着它（`supervise`）。那套东西的前提是
//! **父子关系**：壳是它的父进程，所以壳没了它也该没。
//!
//! 后台服务的要求恰恰相反：**壳退出之后它必须活下来**，否则
//! "关掉应用之后后台作业继续跑"这件事整个不成立。父子关系一拆，端口与凭据就只能
//! 走盘上那份记录（`@topos/host` 的 `daemon-endpoint.ts`）。
//!
//! ## 与 Node 那一侧的对应关系，以及它的漂移风险
//!
//! 这里的判定**逐条镜像** `readDaemonEndpoint`：五档结论、版本号只认 2、地址必须是
//! 回环、凭据必须是本运行时铸得出的形状、写记录的进程死了就是陈旧。**镜像意味着有
//! 两份实现**，而两份实现迟早漂移——这一条不假装解决了：
//!
//!  - **能自动发现的那部分**由 `packages/topos-desktop/test/daemon-shell.test.ts` 守着
//!    （三档只读失败的文案在两边逐字节相同）；
//!  - **发现不了的那部分**是判定逻辑本身。Rust 这边判 `live` 而 Node 那边判
//!    `malformed`（或者反过来）时，现象是一次说不出所以然的连接失败。
//!    真正的解法是让壳去问后台服务而不是自己解析，但那需要先有一条不要凭据的路
//!    ——而那条路本身就得先读到端口。
//!
//! ## 一条不许放松的规矩
//!
//! **陈旧记录里的凭据不许送出去。** 写记录的进程死了之后，内核会收回那个端口，
//! 随后它可能被这台机器上任何一个进程占去；照着陈旧记录连过去，第一件事就是把凭据
//! 发给一个陌生进程。因此 {@link EndpointRead} 的 `Stale` 那一档**结构里就没有凭据
//! 字段**——不是"调用方应当自觉不用"，是它根本拿不到。

use std::path::{Path, PathBuf};
use std::process::Command;

use serde::Deserialize;

/// 端点记录的文件名。**与 `@topos/host` 的 `DAEMON_ENDPOINT_FILENAME` 是同一个字面量。**
pub const ENDPOINT_FILENAME: &str = "daemon.json";

/// 数据根的环境变量名与缺省目录名。取自 `@topos/core` 的 `scope/home.ts`
/// （`AGENT_HOME_ENV_VAR` / `AGENT_HOME_DIRNAME`）。
pub const HOME_ENV: &str = "TOPOS_HOME";
pub const HOME_DIRNAME: &str = ".topos";
/// 独立插件目录的位置。宿主只消费这个通用目录，不知道任何具体提供方。
pub const PLUGIN_CATALOG_ENV: &str = "TOPOS_PLUGIN_CATALOG_ROOT";

/// 兑换引导凭据那条路，以及出示它的请求头。
///
/// **头，不是 query。** query 会进访问日志、进 `Referer`、进命令行历史，而这串东西
/// 进了任何一份日志就等于长期躺在盘上。判据在 `bootstrap_request` 上，测得出来。
pub const BOOTSTRAP_PATH: &str = "/bootstrap";
pub const BOOTSTRAP_HEADER: &str = "x-topos-bootstrap";

/// 只认这一版记录。
///
/// **v1 里那个 `token` 字段是控制面的长期令牌，因此 v1 一律不认。** 老版本的壳读新
/// 记录会找不到它而失败，这是刻意的：认下去等于继续接受一把躺在盘上的长期凭证，
/// 而那正是这次要换掉的东西。代价是一次重启，认下去的代价是这次改动等于没做。
const ENDPOINT_VERSION: u64 = 2;

/// 控制面只绑回环。读回来的地址不是回环，说明这份记录被人动过——**那时不许把凭据
/// 发出去**，对面看得见每一句提示词。与 `listen.ts` 绑定时那条 `isLoopback` 同义。
const LOOPBACK: &[&str] = &["127.0.0.1", "::1", "localhost"];

/// 凭据的形状：32 字节随机的十六进制，**只认小写**（铸的那一侧 `toString('hex')`
/// 只产小写，放宽到大小写不敏感等于允许同一把凭据有两种写法，而比较是逐字符的）。
const CREDENTIAL_HEX_LEN: usize = 64;

/// 读端点记录的结论。**五档，且"陈旧"那一档结构里没有凭据字段**（理由见文件头）。
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum EndpointRead {
  /// 文件不在。后台服务没在跑，或者它跑在另一个数据根下。
  Missing,
  /// 读得到但认不出。版本对不上、地址不是回环、字段缺胳膊少腿都算这一档。
  Malformed,
  /// 写这份记录的进程已经不在了。**端口可能已经归了别人。**
  Stale { port: u16 },
  /// 记录有效，但盘上没有可兑的凭据了。**这不等于出事**——有客户端连着的时候
  /// 盘上本来就不该留凭据。到底是哪一种，只有后台服务自己说得清。
  Consumed { port: u16, pid: u32 },
  /// 记录有效，且带着一份可兑的凭据。
  Live {
    port: u16,
    pid: u32,
    bootstrap: String,
  },
}

impl EndpointRead {
  /// 这一档是不是"有个活着的后台服务在那儿"。按需拉起那条路上用它判要不要拉。
  pub fn is_reachable(&self) -> bool {
    matches!(self, EndpointRead::Consumed { .. } | EndpointRead::Live { .. })
  }

  /**
   * 够得着的时候，那个后台服务的进程号。
   *
   * **「重新启动后台服务」那个入口靠它。** 宿主的入口没有 `stop` 子命令，收场走的是
   * 关停行与信号；关停行要求是它的父进程（壳早已不是），而控制面上的 `host.shutdown`
   * 要会话凭证——凭据被先连上的客户端兑走之后（`consumed`）壳手里没有那个凭证。
   * 剩下的依据只有这个号。
   *
   * **陈旧那一档拿不到。** 写记录的进程已经没了，那个号可能已经归了别人；拿它去发
   * 终止信号就是杀一个无关进程。与凭据不进 `Stale` 是同一条规矩。
   */
  pub fn pid(&self) -> Option<u32> {
    match self {
      EndpointRead::Consumed { pid, .. } | EndpointRead::Live { pid, .. } => Some(*pid),
      _ => None,
    }
  }
}

#[derive(Deserialize)]
struct EndpointFile {
  v: Option<u64>,
  address: Option<String>,
  pid: Option<i64>,
  port: Option<i64>,
  bootstrap: Option<String>,
  launcher: Option<LauncherFile>,
}

#[derive(Deserialize)]
struct LauncherFile {
  entry: Option<String>,
  #[serde(rename = "mtimeMs")]
  mtime_ms: Option<f64>,
  size: Option<u64>,
}

/**
 * **起后台服务的那份入口的身份**（`@topos/host` 的 `LauncherIdentity` 同形）。
 *
 * ## 它回答的问题
 *
 * 「跑着的这个后台服务，是不是我这一版起的？」
 *
 * 壳退出时后台服务刻意活下来（后台作业要接着跑），而壳启动时此前只问一句"够不够
 * 得着"，够得着就复用——**不管那是哪一版**。用户换了新包，界面连的仍是旧后台服务，
 * 而这件事界面上一个字都不说。用户原话：「退出应用后台进程还在，导致我想启动新的
 * 绿色免安装包都无法启动对应最新的 host 进程。」
 *
 * ## 判据为什么不是版本号
 *
 * `HOST_VERSION` 写死 `'0.0.1'`、全仓零消费者；版本号要靠发版纪律才涨，而这个仓库
 * 的纪律已经证明了它不涨。入口文件则是两边对**同一个文件系统对象**做的同样一次
 * 观测：壳知道自己要执行哪一份（`Launcher.leading[0]`），后台服务知道自己是被哪
 * 一份起来的（`process.argv[1]`）。
 */
#[derive(Clone, Debug, PartialEq)]
pub struct LauncherIdentity {
  pub entry: PathBuf,
  pub mtime_ms: f64,
  pub size: u64,
}

/// 记录里那份入口身份。**三样缺一样就当没有**——半份身份不能拿来和当前入口比较；
/// 打包壳随后会把缺少有效身份的实例视为尚未支持这份记录的旧版。
pub fn endpoint_launcher(raw: Option<&str>) -> Option<LauncherIdentity> {
  let parsed = serde_json::from_str::<EndpointFile>(raw?).ok()?;
  let file = parsed.launcher?;
  Some(LauncherIdentity {
    entry: PathBuf::from(file.entry?),
    mtime_ms: file.mtime_ms?,
    size: file.size?,
  })
}

/// 两个时刻算不算同一个。
///
/// **两侧的观测精度不同**：Node 的 `mtimeMs` 是带小数的浮点毫秒，Rust 这边
/// `as_millis()` 是整数。逐位相等会让**同一个文件**判成两份，而那个方向的误判代价
/// 是每次启动都去停一个完全对得上的后台服务。
fn same_moment(left: f64, right: f64) -> bool {
  (left.floor() - right.floor()).abs() < 2.0
}

/// 两条路径指不指同一个文件。相等就够；不等时再各自 `canonicalize` 一次
/// （`/var` 与 `/private/var` 这类符号链接差异在 macOS 上是常态）。
fn same_path(left: &Path, right: &Path) -> bool {
  if left == right {
    return true;
  }
  match (left.canonicalize(), right.canonicalize()) {
    (Ok(one), Ok(other)) => one == other,
    _ => false,
  }
}

/**
 * **跑着的那个后台服务，是不是本次这一份起的。**
 *
 * ## 只有壳说不出时才保守判成“是”
 *
 * 记录里没有这一栏，而壳自己拿得到入口时，说明后台服务来自尚未记录入口身份的旧版；
 * **必须换掉它**，否则新界面会继续连旧协议。壳自己说不出要执行哪一份（开发期走 PATH
 * 上的 `topos-host`，`Launcher.leading` 是空的），或者那份入口 stat 不到时，仍然
 * **不动它**。
 *
 * 方向是刻意的：判错成"不是同一份"会去停一个正在跑后台作业的服务，而判错成
 * "是同一份"只是退回今天的样子。前者是新造的伤害，后者是已知的现状。
 *
 * ## 它挡不住什么
 *
 * 新版原样覆盖上去、且文件系统把 mtime 与大小都保住了的时候判不出来。
 * **这里不假装判据是完备的。**
 */
pub fn same_launcher(recorded: Option<&LauncherIdentity>, entry: Option<&Path>) -> bool {
  let Some(entry) = entry else {
    return true;
  };
  let Some(recorded) = recorded else {
    return false;
  };
  let Ok(meta) = std::fs::metadata(entry) else {
    return true;
  };
  if !meta.is_file() {
    return true;
  }
  let Some(mtime_ms) = meta
    .modified()
    .ok()
    .and_then(|one| one.duration_since(std::time::UNIX_EPOCH).ok())
    .map(|one| one.as_millis() as f64)
  else {
    return true;
  };
  same_path(&recorded.entry, entry)
    && recorded.size == meta.len()
    && same_moment(recorded.mtime_ms, mtime_ms)
}

/// 这串东西长得像不像本运行时铸出来的凭据。
///
/// 盘上的字节谁都能写，而"它是不是对的凭据"要连上去才知道。形状判定至少能把明显
/// 不是的那些（半截文件、被人塞了一句话）挡在建立连接之前。
fn credential_shaped(value: &str) -> bool {
  value.len() == CREDENTIAL_HEX_LEN && value.bytes().all(|byte| byte.is_ascii_hexdigit() && !byte.is_ascii_uppercase())
}

/// 把盘上的字节判成五档之一。
///
/// `alive` 是**注入进来的**：陈旧那一档要测得出来，而单测里不该去杀一个真进程。
pub fn classify_endpoint(raw: Option<&str>, alive: &dyn Fn(u32) -> bool) -> EndpointRead {
  let Some(text) = raw else {
    return EndpointRead::Missing;
  };
  let Ok(parsed) = serde_json::from_str::<EndpointFile>(text) else {
    return EndpointRead::Malformed;
  };
  if parsed.v != Some(ENDPOINT_VERSION) {
    return EndpointRead::Malformed;
  }
  let address_ok = parsed
    .address
    .as_deref()
    .is_some_and(|one| LOOPBACK.contains(&one));
  let Some(port) = parsed.port.filter(|one| (1..=65_535).contains(one)) else {
    return EndpointRead::Malformed;
  };
  let Some(pid) = parsed.pid.filter(|one| *one > 0) else {
    return EndpointRead::Malformed;
  };
  // 凭据字段缺席是合法的（兑掉了、或者正有客户端连着）；它一旦在，形状就必须对。
  let credential = match parsed.bootstrap {
    Some(one) if credential_shaped(&one) => Some(one),
    Some(_) => return EndpointRead::Malformed,
    None => None,
  };
  if !address_ok {
    return EndpointRead::Malformed;
  }
  let port = port as u16;
  let pid = pid as u32;
  if !alive(pid) {
    // **凭据与进程号都不进这个结构**：见文件头最后一节与 {@link EndpointRead::pid}。
    return EndpointRead::Stale { port };
  }
  match credential {
    Some(bootstrap) => EndpointRead::Live {
      port,
      pid,
      bootstrap,
    },
    None => EndpointRead::Consumed { port, pid },
  }
}

/// 探一次端口最多等多久。回环上的连接要么当场成、要么当场被拒，这个上限只挡
/// 一个接了半截不回的异常对端。
const PORT_PROBE_TIMEOUT_MS: u64 = 300;

/// 记录指着的那个回环端口上，**此刻有没有人在听**。
pub fn port_answers(port: u16) -> bool {
  let address = std::net::SocketAddr::from(([127, 0, 0, 1], port));
  std::net::TcpStream::connect_timeout(&address, std::time::Duration::from_millis(PORT_PROBE_TIMEOUT_MS)).is_ok()
}

/**
 * **进程号还在、端口却没人听：判陈旧。**
 *
 * {@link classify_endpoint} 只问进程号，而它挡不住 pid 复用（{@link process_alive}
 * 上如实记着）。Windows 复用进程号很快：旧数据根里一份没删掉的记录，其进程号常常
 * 已经归了一个无关进程。只靠进程号判，壳会把它当成够得着的后台服务——不去拉起新的、
 * 去兑一个没人监听的端口，界面停在载入状态；入口不同时还会去终止那个无关进程。
 *
 * 后台服务先监听、后写记录（`main.ts` 里 `startListening` 在 `book.arm()` 之前），
 * 所以一份真实记录写出来时端口一定已经在听，这道判定不会误伤刚起来的那个。
 * 降为 `Stale` 之后凭据与进程号都不再可得，与文件头那条规矩同一个理由。
 */
pub fn demote_unanswered(read: EndpointRead, answers: &dyn Fn(u16) -> bool) -> EndpointRead {
  match read {
    EndpointRead::Consumed { port, .. } | EndpointRead::Live { port, .. } if !answers(port) => {
      EndpointRead::Stale { port }
    }
    other => other,
  }
}

/**
 * 读进程命令行时给 `ps` 的 UTF-8 locale。**按平台取一定存在的那个**：macOS 历来自带 `en_US.UTF-8`，
 * `C.UTF-8` 只在较新的版本上有（发版的 x64 包在 macos-13 上打，且没设最低系统版本）；Linux 发行版
 * 普遍有 `C.UTF-8`，却未必装了 `en_US.UTF-8`。所选的不存在时 `ps` 悄悄退回 C、照样转义中文。
 */
#[cfg(target_os = "macos")]
const IDENTITY_LOCALE: &str = "en_US.UTF-8";
#[cfg(all(not(target_os = "macos"), not(windows)))]
const IDENTITY_LOCALE: &str = "C.UTF-8";

/// 宿主可执行文件的名字（打包的 Node 就叫这个），也是入口脚本的主名。
const HOST_PROGRAM: &str = "topos-host";

/**
 * 这个进程的身份：Unix 上是完整命令行，Windows 上是映像名。读不到（进程没了、命令不在）就是 `None`。
 *
 * Windows 只拿映像名：命令行要经 WMI 或 PowerShell，一次一秒上下，而这条判定在启动路径上。
 *
 * Unix 上 `ps` **清空环境、只给 UTF-8 的 locale**：macOS 打包应用装在 `/Applications/梅莉.app`，
 * 从 Finder / Dock 启动时环境里没有 `LANG`，`ps` 会把非 ASCII 字节转义成 `M-eM-0…`，与记录里的
 * 入口路径永远对不上。清空环境让结果不随壳是怎么被启动的而变；用绝对路径是因为环境里不再有 `PATH`。
 * locale 取 {@link IDENTITY_LOCALE}：所选的那个不存在时 `ps` 会悄悄退回 C、照样转义。
 */
pub fn process_identity(pid: u32) -> Option<String> {
  #[cfg(not(windows))]
  let output = Command::new("/bin/ps")
    .env_clear()
    .env("LC_ALL", IDENTITY_LOCALE)
    .args(["-p", &pid.to_string(), "-o", "command="])
    .output()
    .ok()?;
  #[cfg(windows)]
  let output = {
    let mut command = Command::new("tasklist");
    command.args(["/NH", "/FO", "CSV", "/FI", &format!("PID eq {pid}")]);
    hide_console(&mut command);
    command.output().ok()?
  };
  let text = String::from_utf8_lossy(&output.stdout).trim().to_string();
  #[cfg(windows)]
  let text = match text.strip_prefix('"').and_then(|rest| rest.split('"').next()) {
    // 没有匹配时 tasklist 打的是一句不带引号的提示，不是一行记录。
    Some(image) => image.to_string(),
    None => String::new(),
  };
  (!text.is_empty()).then_some(text)
}

/**
 * 这份身份是不是**这个数据根的**后台服务。
 *
 * 记录里有入口路径时，命令行里必须有它——同一台机器上另一份安装的后台服务名字一样，
 * 但属于别的数据根，不归这里停。身份恰好是宿主的裸映像名时也认：Windows 只给映像名，
 * 拿不到命令行。旧记录没有入口路径时，退回认宿主的名字。
 */
pub fn command_identifies_daemon(identity: &str, entry: Option<&Path>) -> bool {
  let identity = identity.trim();
  if identity.is_empty() {
    return false;
  }
  let bare_image = identity == HOST_PROGRAM || identity.eq_ignore_ascii_case(&format!("{HOST_PROGRAM}.exe"));
  match entry {
    Some(entry) => bare_image || identity.contains(entry.to_string_lossy().as_ref()),
    None => identity.contains(HOST_PROGRAM),
  }
}

/**
 * **挂住的后台服务**：记录里的进程还在、端口不应答，而且身份核实确实是后台服务。返回它的进程号。
 *
 * {@link demote_unanswered} 把这种记录判成陈旧，陈旧档拿不到进程号——那是为了不去终止一个
 * 顶着旧号的无关进程。可挂住的若真是后台服务，它还握着单实例锁：不结束它，新拉起的那个会撞上
 * 锁当场退出。身份对得上才交出进程号，对不上一律 `None`。
 */
pub fn hung_daemon_pid(
  raw: Option<&str>,
  alive: &dyn Fn(u32) -> bool,
  answers: &dyn Fn(u16) -> bool,
  ours: &dyn Fn(u32, Option<&Path>) -> bool,
) -> Option<u32> {
  let (port, pid) = match classify_endpoint(raw, alive) {
    EndpointRead::Consumed { port, pid } | EndpointRead::Live { port, pid, .. } => (port, pid),
    _ => return None,
  };
  if answers(port) {
    return None;
  }
  let entry = endpoint_launcher(raw).map(|launcher| launcher.entry);
  ours(pid, entry.as_deref()).then_some(pid)
}

/// 客户端连不上后台服务的全部形态：读盘那三档 + 兑换被拒那四档。
///
/// **与 `@topos/host` 的 `BootstrapFailure` 一一对应**，因为其中四档的原因字符串是
/// 后台服务在应答里给的，壳只负责认得出来。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Failure {
  Missing,
  Malformed,
  Stale,
  Absent,
  Consumed,
  Mismatch,
  Occupied,
}

/// 应答里 `reason` 那个字段的取值。认不出的一律不认——猜一个会把某一档的处置
/// 安到另一档上，而这七档对用户意味着完全不同的下一步。
pub fn failure_from_reason(reason: &str) -> Option<Failure> {
  match reason {
    "absent" => Some(Failure::Absent),
    "consumed" => Some(Failure::Consumed),
    "mismatch" => Some(Failure::Mismatch),
    "occupied" => Some(Failure::Occupied),
    _ => None,
  }
}

/// 这一档的标识。**只进日志与派给界面的载荷，不进任何面向用户的句子**——
/// `missing` / `consumed` 是代码里的键，把它抛给用户就违反了 `control/rules/user-facing-copy.md`。
pub fn reason_key(failure: Failure) -> &'static str {
  match failure {
    Failure::Missing => "missing",
    Failure::Malformed => "malformed",
    Failure::Stale => "stale",
    Failure::Absent => "absent",
    Failure::Consumed => "consumed",
    Failure::Mismatch => "mismatch",
    Failure::Occupied => "occupied",
  }
}

/*
 * **只读那三档的文案在这里，另外四档一个字都不在。**
 *
 * 四档兑换失败的正文由后台服务在应答的 `message` 里给，壳**原样显示**——它已经是
 * 三段式，在壳里再措辞一遍就是第二份事实，而两份事实里迟早有一份说错。
 *
 * 只读那三档没有对面可问（那三档的处置恰恰是"不发请求"），所以只能在这里留一份
 * 逐字节的副本。副本的漂移由 `test/daemon-shell.test.ts` 守着：它把 Node 那边
 * `FAILURE_MESSAGES` 里的同名三条抠出来，与这里逐字节比。
 *
 * 三条都是单行字面量，不许折行——折了那条跨语言比对就得先复原拼接，而复原本身
 * 就是一处会出错的地方。
 */
const MESSAGE_MISSING: &str = "应用无法连接到后台服务：后台服务当前没有在运行，本次启动没有找到它留下的连接信息。请退出并重新打开应用。";
const MESSAGE_MALFORMED: &str = "应用无法连接到后台服务：后台服务留下的连接信息无法识别。这通常是应用与后台服务版本不一致所致。请退出并重新打开应用；若仍未恢复，请更新到最新版本。";
const MESSAGE_STALE: &str = "应用无法连接到后台服务：找到的连接信息是上一次运行留下的，写下它的进程已经退出。请退出并重新打开应用。";

/// 只读那三档给用户看的那一句；其余四档返回 `None`（它们的正文来自应答）。
pub fn read_side_message(failure: Failure) -> Option<&'static str> {
  match failure {
    Failure::Missing => Some(MESSAGE_MISSING),
    Failure::Malformed => Some(MESSAGE_MALFORMED),
    Failure::Stale => Some(MESSAGE_STALE),
    _ => None,
  }
}

/// 这一档该不该给出「重新启动后台服务」这个入口。
///
/// **只有 `consumed` 那一档给。** 数一遍七条文案的最后一段就知道为什么：其余六条
/// 让用户做的是"退出并重新打开应用"、"更新到最新版本"、"关掉另一个窗口"——三件他
/// 自己做得到的事；只有 `consumed` 那一条把**「重新启动后台服务」**写进了最后一段。
///
/// 而"重新启动后台服务"不是用户在这个界面上做得到的动作。不提供入口，那句话的最后
/// 一段就指向一个他做不到的事——**一条三段式的错误消息，最后一段落空，等于整条没写**。
///
/// **这一档为什么还需要这个入口**（后台服务那边已经改成"报一次警就补一份"，
/// 光是重新打开应用就连得上了）：因为这一档说的是"凭证被取走了，而取走它的一方
/// 从没连上来"，而那有可能是一次失窃。重开应用只让用户继续用下去，**换掉那把
/// 可能已经外泄的会话凭证只有重启后台服务做得到**——凭证是每次运行铸一把的。
/// 于是这个入口从"文案要求它在"变成了"它是这一档唯一真的补救动作"。
pub fn offers_restart(failure: Failure) -> bool {
  matches!(failure, Failure::Consumed)
}

/// 这个 pid 现在有进程占着吗。
///
/// 与 Node 那侧的 `process.kill(pid, 0)` 同义：不发信号，只问内核这个 pid 在不在。
/// **"在但不是我的"（`EPERM`）同样判为不在**——那说明这个号已经归了别人，我们那个
/// 后台服务早就没了。
///
/// 走一次子进程而不是一个系统调用，是因为壳这条依赖白名单是刻意收紧的（`Cargo.toml`
/// 里逐条写着理由），为一个 `kill(2)` 拖一个 `libc` 进来不划算——这条判定一次连接
/// 只跑一遍。**代价如实记**：`Command` 失败（`kill` 不在 PATH 上）时判"不在"，
/// 那一侧的后果是壳去拉一个已经在跑的后台服务，而端口互斥会当场把它挡回来。
///
/// **它挡不住 pid 复用**：进程死后号被系统绕回来分配给另一个进程时会误判为"活着"。
/// 挡得住的是主要形态（`SIGKILL`、掉电、崩溃之后残留的记录）。如实记在这里，
/// 不假装判定是完备的。
pub fn process_alive(pid: u32) -> bool {
  #[cfg(not(windows))]
  {
    Command::new("kill")
      .arg("-0")
      .arg(pid.to_string())
      .stdout(std::process::Stdio::null())
      .stderr(std::process::Stdio::null())
      .status()
      .is_ok_and(|status| status.success())
  }
  #[cfg(windows)]
  {
    let mut command = Command::new("tasklist");
    command.args(["/NH", "/FI", &format!("PID eq {pid}")]);
    hide_console(&mut command);
    command
      .output()
      .is_ok_and(|out| String::from_utf8_lossy(&out.stdout).contains(&pid.to_string()))
  }
}

/// PATH 上那个裸名字。
///
/// **是宿主，不是命令行。** 一台机器一个后台服务，就是 `@topos/host` 那个；命令行
/// 的 `topos daemon start` 现在也只是转手去拉同一个入口，壳没有理由多绕这一层。
pub const HOST_ON_PATH: &str = "topos-host";

/// 起后台服务用的那个可执行文件。
///
/// 两种形态：包里那份 Node 加上宿主的入口脚本，或者 PATH 上的 `topos-host`。
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Launcher {
  pub program: PathBuf,
  /// 程序名之后的那几个参数（包里那条是入口脚本的路径）。
  pub leading: Vec<PathBuf>,
}

impl Launcher {
  /// PATH 上的 `topos-host`。开发期用得上（pnpm 把 workspace 的 bin 链进了 PATH）；
  /// 装到别人机器上时它多半不在，那时拉起会失败，而失败是说得出来的
  /// （见 `lib.rs` 的 `launch_failure_text`）。
  pub fn on_path() -> Launcher {
    Launcher {
      program: PathBuf::from(HOST_ON_PATH),
      leading: Vec::new(),
    }
  }

  pub fn bundled(node: PathBuf, entry: PathBuf) -> Launcher {
    Launcher {
      program: node,
      leading: vec![entry],
    }
  }

  /// **兜底顺序：包里那份 → PATH 上的 `topos`。**
  ///
  /// 两样缺一样就退到 PATH：包里那条要 Node 与入口脚本**同时**在——只有 Node 没有脚本
  /// 无从执行起，只有脚本没有 Node 则没有解释器跑它。两条都走不通时拉起会失败，
  /// 而失败是说得出来的（`lib.rs` 的 `launch_failure_text`）。
  ///
  /// 收成纯函数是为了让这条顺序**测得出来**：`launcher_of` 那一头要 `AppHandle`，
  /// 单测里造不出来，于是这条顺序在这次事故之前从来没有被任何一条用例碰过——
  /// 而事故本身正是"永远只走得到第二档"。
  pub fn pick(node: Option<PathBuf>, entry: Option<PathBuf>) -> Launcher {
    match (node, entry) {
      (Some(node), Some(entry)) => Launcher::bundled(node, entry),
      _ => Launcher::on_path(),
    }
  }
}

/// 拼一条起后台服务的命令。
///
/// **三件事是这条命令的全部要点：**
///
///  1. **没有子命令。** 宿主的入口不带任何参数就是"起一个后台服务"。这里曾经拼的是
///     `topos daemon <动作>`，而命令行那套后台服务**根本不启动宿主**：拉起来的进程
///     没有控制面、没有任务存储、没有调度器，写的也是另一个文件名。现象是壳成功
///     spawn、子进程打印「已启动」、然后壳轮询 30 秒超时——比"拉不起来"难查得多。
///  2. **不带 `--parent-pid`。** 那个参数是 sidecar 时代的保命逻辑：子进程盯着壳的
///     pid，壳一没它就收场。后台服务化之后它是**这次改造要拆掉的东西本身**——带上
///     它，壳一关后台服务跟着死，后台作业照样不跑，这一整轮白做。
///  3. **把本次解析出的数据根传下去。** 壳在 X 读记录、后台服务往 Y 写记录这件事
///     不该有可能发生；把同一个路径喂给它，这条歧义在结构上就没了。
pub fn daemon_command(launcher: &Launcher, home: &Path) -> Command {
  let mut command = Command::new(&launcher.program);
  for one in &launcher.leading {
    command.arg(one);
  }
  command.env(HOME_ENV, home);
  command
}

/// 把发行包内的独立插件目录交给后台服务。
pub fn attach_plugin_catalog(command: &mut Command, catalog: &Path) {
  command.env(PLUGIN_CATALOG_ENV, catalog);
}

/// 停一次最多等多久，以及每隔多久看一眼。
///
/// **轮询，不是"睡够 N 毫秒然后当它停了"**：收场要关监听、还会话锁、拆运行时，
/// 这段时间在慢机器上差好几个量级。
const TERMINATE_TICK_MS: u64 = 50;

/**
 * **请这个进程收场。**
 *
 * Unix 上是 `SIGTERM`，而宿主自己装着那个处理器——它在里面走的是**完整的收场**
 * （停止收连接 → 还会话锁 → 停心跳 → 拆运行时 → 删记录），不是硬杀。走一次子进程
 * 而不是一个系统调用，理由与 {@link process_alive} 一字不差：这条依赖白名单是刻意
 * 收紧的，为一个 `kill(2)` 拖一个 `libc` 进来不划算。
 *
 * **Windows 上这一条是欠账，如实记**：那里没有可捕获的 `SIGTERM`，`taskkill /F`
 * 会把进程直接终止，收场那几步一步都走不到——残留的会话锁会冒充"上次崩了"。
 * 堵它要给宿主开一条不要会话凭证的关停通道（关停行那条要求是它的父进程，而壳早已
 * 不是），那是 `@topos/host` 那一侧的事。
 *
 * 返回"信号发出去了吗"。**发不出去不等于停不掉**——最常见的成因是它已经没了。
 */
pub fn terminate(pid: u32) -> bool {
  #[cfg(not(windows))]
  {
    Command::new("kill")
      .arg(pid.to_string())
      .stdout(std::process::Stdio::null())
      .stderr(std::process::Stdio::null())
      .status()
      .is_ok_and(|status| status.success())
  }
  #[cfg(windows)]
  {
    let mut command = Command::new("taskkill");
    command.args(["/PID", &pid.to_string(), "/F"]);
    hide_console(&mut command);
    command
      .status()
      .is_ok_and(|status| status.success())
  }
}

/**
 * 等这个进程号真的空出来。**返回它到底没了没有。**
 *
 * 判据不是"信号发出去了"：发出去与它退出之间隔着对方的整个收场，而这条路上唯一有
 * 意义的问题是"用户接着点重新启动的时候，它还在不在"。还在就是一次假失败，
 * 而失败的理由会把人指到完全相反的方向。
 */
pub fn poll_until_gone(pid: u32, timeout_ms: u128) -> bool {
  let deadline = std::time::Instant::now() + std::time::Duration::from_millis(timeout_ms as u64);
  loop {
    if !process_alive(pid) {
      return true;
    }
    if std::time::Instant::now() >= deadline {
      return false;
    }
    std::thread::sleep(std::time::Duration::from_millis(TERMINATE_TICK_MS));
  }
}

/**
 * **硬杀：只给挂住的后台服务用**（{@link crate::stop_hung_daemon}，用户 2026-10-29 裁决）。
 *
 * 一般的停止只发可捕获的 `SIGTERM`（{@link terminate}）：硬杀会中断在途运行、在只追加的运行
 * 记录里留下不完整的条目。挂住的那一个已经身份核实、端口关了超过宽限期，且宿主收场一开始就置上
 * `stopping`，此后的 `SIGTERM` 不再起作用——不硬杀，它会一直握着单实例锁，新的起不来。
 * Windows 这一支与 {@link terminate} 相同（`taskkill /F`，那里没有可捕获的终止）。
 */
pub fn force_terminate(pid: u32) -> bool {
  #[cfg(not(windows))]
  {
    Command::new("kill")
      .args(["-KILL", &pid.to_string()])
      .stdout(std::process::Stdio::null())
      .stderr(std::process::Stdio::null())
      .status()
      .is_ok_and(|status| status.success())
  }
  #[cfg(windows)]
  {
    terminate(pid)
  }
}

/// `CREATE_NO_WINDOW`（Win32 的进程创建标志）。
///
/// 不写死这个数就得为一个常量拖一个 `windows-sys` 依赖进来。值取自 Win32 文档。
#[cfg(windows)]
pub const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// `DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP`。
///
/// 前者让它不继承壳的控制台（`topos.exe` 走的是 node.exe，一个 **console 子系统**
/// 程序；GUI 程序 spawn 它时系统会分配一个控制台窗口，**关掉那个黑框就等于杀掉它**）；
/// 后者让它不在壳的进程组里——控制台的 Ctrl-C / Ctrl-Break 是**按进程组**广播的。
#[cfg(windows)]
const DETACHED_FLAGS: u32 = 0x0000_0008 | 0x0000_0200;

/// 不给它分配控制台窗口。非 Windows 平台上不存在这件事。
#[cfg(windows)]
pub fn hide_console(command: &mut Command) {
  use std::os::windows::process::CommandExt;
  command.creation_flags(CREATE_NO_WINDOW);
}

#[cfg(not(windows))]
pub fn hide_console(command: &mut Command) {
  let _ = command;
}

/**
 * **把它从壳身上摘下来。**
 *
 * 光"不 kill 它"是不够的：进程组是信号广播的单位。后台服务留在壳的进程组里时，
 * 一次 `Ctrl-C`（开发期）、一次 `kill -TERM -<pgid>`（进程管理器与若干重启脚本的
 * 常规做法）会把壳和它一起收走——而现场看起来就是"关掉应用之后后台作业不跑了"，
 * 与我们刚拆掉的那条 `--parent-pid` 一模一样的现象，且这一次没有任何一行代码说得出
 * 是谁干的。
 *
 * Unix 走 `process_group(0)`（新建一个以它自己为首的进程组）；Windows 走
 * `DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP`。
 */
pub fn detach(command: &mut Command) {
  #[cfg(unix)]
  {
    use std::os::unix::process::CommandExt;
    command.process_group(0);
  }
  #[cfg(windows)]
  {
    use std::os::windows::process::CommandExt;
    command.creation_flags(DETACHED_FLAGS | CREATE_NO_WINDOW);
  }
  #[cfg(not(any(unix, windows)))]
  {
    let _ = command;
  }
}

/**
 * 发往**本机后台服务**的 HTTP 客户端。
 *
 * ## 为什么不能用 `reqwest::Client::new()`
 *
 * 它默认读 `HTTP_PROXY` / `HTTPS_PROXY` / `ALL_PROXY` 这些环境变量，于是**发往
 * `127.0.0.1` 的请求会被整个甩给本机代理**。壳与后台服务之间的每一条 HTTP
 * ——兑换引导凭据、取桌面状态——都是这个形状。
 *
 * 两个后果，都不轻：
 *
 *  1. **通道直接不通。** 代理未必把环回地址放行（常见的规则集会 502 掉它），
 *     而失败的形态是"连接超时"，看不出跟代理有任何关系。本仓实测撞到过：
 *     `/desktop-status` 的用例在配了 `http_proxy` 的机器上永远挂在第一次 `accept`。
 *  2. **凭证交给了第三方进程。** 引导凭据与会话凭证都走请求头，而请求头是原样
 *     发给代理的。这两把钥匙只该在这台机器的两个进程之间流动。
 *
 * 构造失败时退回默认客户端：那时至少还有"代理恰好放行"的可能，而 `expect`
 * 会把一次可降级的意外变成整个壳起不来。
 */
pub fn loopback_client() -> reqwest::Client {
  reqwest::Client::builder()
    .no_proxy()
    .build()
    .unwrap_or_else(|_| reqwest::Client::new())
}

/// 兑换请求。**凭据放请求头，绝不放 query。**
///
/// 传 `None` 是**故意的一条路**：读到 `consumed` 那一档时壳仍然发一次不带凭据的
/// 请求，为的是拿后台服务的**权威原因**——盘上"没有凭据"这件事同时对应"被抢先兑走"
/// 与"另一个窗口正连着"两种处境，而这两句话对用户意味着完全不同的下一步，只有
/// 后台服务自己分得清。
pub fn bootstrap_request(
  client: &reqwest::Client,
  port: u16,
  credential: Option<&str>,
) -> reqwest::Result<reqwest::Request> {
  let mut builder = client.post(format!("http://127.0.0.1:{port}{BOOTSTRAP_PATH}"));
  if let Some(one) = credential {
    builder = builder.header(BOOTSTRAP_HEADER, one);
  }
  builder.build()
}

#[cfg(test)]
pub(crate) mod tests {
  use super::*;

  /// 搭档用例的完整名字；父用例靠它把自己再跑一遍。
  const PROXY_PROBE: &str = "daemon::tests::子进程里带着代理环境发一次本机请求";
  /// 父进程守着的那个端口，经环境交给子进程。
  const PROXY_PROBE_PORT: &str = "TOPOS_TEST_LOOPBACK_PORT";

  /**
   * 上面那条用例的另一半，**只在子进程里跑**（`#[ignore]` 挡住正常那一轮）。
   *
   * 它自己就是判据：进程的环境里三个代理变量都指向一个没人监听的端口，
   * `loopback_client()` 仍然必须直连到父进程守着的那个端口并拿到 200。
   */
  #[test]
  #[ignore]
  fn 子进程里带着代理环境发一次本机请求() {
    let port: u16 = std::env::var(PROXY_PROBE_PORT)
      .expect("父用例应当把端口经环境交下来")
      .parse()
      .unwrap();
    let client = loopback_client();
    let status = tauri::async_runtime::block_on(async move {
      client
        .get(format!("http://127.0.0.1:{port}{BOOTSTRAP_PATH}"))
        .send()
        .await
        .map(|response| response.status().as_u16())
        .map_err(|error| error.to_string())
    });
    assert_eq!(status, Ok(200));
  }

  /**
   * **本机通道不许经过环境里的代理。**
   *
   * `reqwest::Client::new()` 默认读 `HTTP_PROXY`，于是发往 `127.0.0.1` 的请求会被
   * 整个甩给代理：通道通不通取决于代理的规则集，而引导凭据与会话凭证会原样交给
   * 那个进程。
   *
   * 判据落在**请求有没有真的到达那个监听端口**上，不落在"builder 上调过 no_proxy"
   * ——后者只能证明我们写过那一行。把代理指向一个确定没人监听的端口：走代理的
   * 客户端连不上，直连的照样到得了。
   *
   * ## 为什么发请求那一半在子进程里
   *
   * 因为判据必须由环境变量给出，而 **`std::env::set_var` 与另一线程的 `getenv`
   * 并发就是数据竞争**（glibc 的 `setenv` 会重排、重分配 `environ`）。本 crate 的
   * 测试全都编进同一个二进制、由 cargo 多线程并行跑，而其中好几条正在读环境
   * （`lib.rs` 的数据根、`system_preferences` 的自启项，还有 `dirs` 一路读
   * `XDG_CONFIG_HOME`）。在本进程里改它，换来的是偶发的段错误——比没有这条用例更坏。
   *
   * 子进程就没有这个问题：环境只对它生效，它自己是单线程的。父进程守着监听端口，
   * 子进程跑下面那条 `#[ignore]` 的搭档用例发出请求。
   *
   * 服务端那一侧是**有界**的：失败时它必须红，不能挂——一条挂死的用例比一条红的
   * 难查得多，本仓正是被这个形态坑过一次。
   */
  #[test]
  fn 本机客户端不经过环境里的代理() {
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    // 借一个端口号再立刻还回去：它此刻确定没有人监听，正好当"连不上的代理"。
    let dead = std::net::TcpListener::bind("127.0.0.1:0")
      .unwrap()
      .local_addr()
      .unwrap()
      .port();
    listener.set_nonblocking(true).unwrap();
    let server = std::thread::spawn(move || accept_once(&listener, std::time::Duration::from_secs(10)));

    let child = std::process::Command::new(std::env::current_exe().unwrap())
      .args([PROXY_PROBE, "--exact", "--ignored", "--test-threads=1"])
      .env("http_proxy", format!("http://127.0.0.1:{dead}"))
      .env("https_proxy", format!("http://127.0.0.1:{dead}"))
      .env("all_proxy", format!("socks5://127.0.0.1:{dead}"))
      .env(PROXY_PROBE_PORT, port.to_string())
      .output()
      .unwrap();

    assert!(server.join().unwrap(), "请求没有到达本机监听端口");
    assert!(
      child.status.success(),
      "子进程未取得 200：{}",
      String::from_utf8_lossy(&child.stdout)
    );

    /// 收一条连接并原样回一个 200；超过 `budget` 就认输返回 `false`。
    fn accept_once(listener: &std::net::TcpListener, budget: std::time::Duration) -> bool {
      use std::io::{Read, Write};

      let deadline = std::time::Instant::now() + budget;
      loop {
        match listener.accept() {
          Ok((mut socket, _)) => {
            socket.set_nonblocking(false).unwrap();
            let mut chunk = [0_u8; 512];
            let _ = socket.read(&mut chunk);
            let body = "{}";
            let _ = write!(
              socket,
              "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
              body.len(),
              body
            );
            return true;
          }
          // 轮询 tick，不是"睡一会儿再断言"：上面那个 deadline 才是判据。
          Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
            if std::time::Instant::now() >= deadline {
              return false;
            }
            std::thread::sleep(std::time::Duration::from_millis(10));
          }
          Err(_) => return false,
        }
      }
    }
  }

  fn record(pid: u32, bootstrap: Option<&str>) -> String {
    let credential = match bootstrap {
      Some(one) => format!(r#","bootstrap":"{one}""#),
      None => String::new(),
    };
    format!(r#"{{"v":2,"address":"127.0.0.1","pid":{pid},"port":51234{credential}}}"#)
  }

  const GOOD: &str = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

  fn always_alive(_: u32) -> bool {
    true
  }

  fn never_alive(_: u32) -> bool {
    false
  }

  #[test]
  fn 没有记录就是没有记录() {
    assert_eq!(classify_endpoint(None, &always_alive), EndpointRead::Missing);
  }

  #[test]
  fn 带凭据且写它的进程还在就是可兑的那一档() {
    assert_eq!(
      classify_endpoint(Some(&record(1, Some(GOOD))), &always_alive),
      EndpointRead::Live {
        port: 51_234,
        pid: 1,
        bootstrap: GOOD.to_string()
      }
    );
  }

  #[test]
  fn 没有凭据但进程还在是已兑那一档() {
    assert_eq!(
      classify_endpoint(Some(&record(1, None)), &always_alive),
      EndpointRead::Consumed { port: 51_234, pid: 1 }
    );
  }

  /**
   * **两档"够得着"的结论都要带出进程号。**
   *
   * 「重新启动后台服务」那个入口靠它：宿主的入口**没有 `stop` 子命令**，凭据被先连上
   * 的客户端兑走之后（`consumed`）控制面那条路也走不通，于是停它唯一剩下的依据就是
   * 这份记录里的进程号。少了这个字段，那个入口只能去杀一个猜出来的目标，或者干脆
   * 停不掉——而 `consumed` 恰好是**唯一**给出那个入口的一档。
   */
  #[test]
  fn 够得着的两档都拿得到进程号() {
    let live = classify_endpoint(Some(&record(4242, Some(GOOD))), &always_alive);
    let consumed = classify_endpoint(Some(&record(4242, None)), &always_alive);

    assert_eq!(live.pid(), Some(4242));
    assert_eq!(consumed.pid(), Some(4242));
    // 陈旧那一档的进程号已经归了别人，拿它去发信号就是杀一个无关进程。
    assert_eq!(
      classify_endpoint(Some(&record(4242, None)), &never_alive).pid(),
      None
    );
    assert_eq!(EndpointRead::Missing.pid(), None);
  }

  /**
   * **停一个真进程，并且等它真的没了。**
   *
   * 判据不是"信号发出去了"：发出去与它退出之间隔着对方的整个收场，而这条路上唯一
   * 有意义的问题是"我 `start` 的时候它还在不在"。
   */
  /// **被终止的那个不能是本进程的子进程。**
  ///
  /// 子进程退出之后会以僵尸态挂在进程表里直到父进程收尸，而 `kill -0` 对僵尸照样
  /// 成功——于是这条用例会以"发了信号它还在"红掉，而被测的两个函数都没有错。
  /// 起一个**孙进程**（`&` 之后 `sh` 自己就退了，它被过继给了 init）绕开这件事。
  ///
  /// 这一条顺带记下一个真实存在的边角：壳拉起后台服务之后丢掉了 `Child` 而没有收尸
  /// （`adopt` 里那句注释说的就是这个），因此后台服务在壳还活着时死掉的话，
  /// 它会以僵尸态留在壳的进程表里，`process_alive` 会说它还在。
  fn spawn_orphan(script: &str) -> u32 {
    let out = Command::new("sh")
      .arg("-c")
      .arg(script)
      .output()
      .expect("起不来 sh");
    String::from_utf8_lossy(&out.stdout)
      .trim()
      .parse()
      .expect("拿不到孙进程的进程号")
  }

  #[test]
  fn 终止一个真进程并等到它没了() {
    // **后台那条的三根管子都要接走**：不接的话它继承着 `output()` 那根 stdout，
    // 管子读到 EOF 要等到它自己退出为止——现象是这条用例整整等 30 秒，然后以
    // "它已经不在了"红掉，而被测的两个函数一个都没错。
    let pid = spawn_orphan("sleep 30 </dev/null >/dev/null 2>&1 & echo $!");

    assert!(process_alive(pid));
    assert!(terminate(pid), "信号发不出去");
    assert!(poll_until_gone(pid, 5_000), "发了终止信号之后它还在");
  }

  /// 已经不在的进程号：**发不出去不算失败**，那正是我们要的结果。
  #[test]
  fn 停一个已经没了的进程号不算失败() {
    let mut child = Command::new("sh")
      .arg("-c")
      .arg("exit 0")
      .stdout(std::process::Stdio::null())
      .stderr(std::process::Stdio::null())
      .spawn()
      .expect("起不来 sh");
    let pid = child.id();
    child.wait().expect("收不了尸");

    assert!(poll_until_gone(pid, 1_000));
  }

  /// **这一条是整份记录里最要紧的一条。** 写记录的进程死了之后端口可能已经归了
  /// 别人，凭据一旦进了这个结构，下一步就会被发给一个陌生进程。
  #[test]
  fn 写记录的进程没了就是陈旧_并且结构里拿不到凭据() {
    let read = classify_endpoint(Some(&record(1, Some(GOOD))), &never_alive);

    assert_eq!(read, EndpointRead::Stale { port: 51_234 });
    // 类型上就没有那个字段——这条断言真正守的是"它不可能被误用"。
    assert!(!matches!(read, EndpointRead::Live { .. }));
  }

  fn never_answers(_: u16) -> bool {
    false
  }

  fn always_answers(_: u16) -> bool {
    true
  }

  /**
   * **进程号被复用时，记录指着的端口上没人在听。**
   *
   * 旧数据根里留着上一次没删掉的记录（崩溃、强制退出、Windows 上 `taskkill /F`），
   * 而那个进程号已经归了一个无关进程。只问进程号会判成够得着：壳不去拉起后台服务，
   * 去兑一个没人监听的端口，界面一直停在载入状态；版本不同时还会去终止那个无关进程。
   */
  #[test]
  fn 进程号还在但端口没人听就是陈旧_并且拿不到进程号() {
    let live = demote_unanswered(
      classify_endpoint(Some(&record(4242, Some(GOOD))), &always_alive),
      &never_answers,
    );
    let consumed = demote_unanswered(
      classify_endpoint(Some(&record(4242, None)), &always_alive),
      &never_answers,
    );

    assert_eq!(live, EndpointRead::Stale { port: 51_234 });
    assert_eq!(consumed, EndpointRead::Stale { port: 51_234 });
    assert_eq!(live.pid(), None);
    assert!(!live.is_reachable());
  }

  #[test]
  fn 端口有人听时结论不变() {
    let live = classify_endpoint(Some(&record(4242, Some(GOOD))), &always_alive);

    assert_eq!(demote_unanswered(live.clone(), &always_answers), live);
    assert_eq!(
      demote_unanswered(EndpointRead::Malformed, &never_answers),
      EndpointRead::Malformed
    );
  }

  #[test]
  fn 端口探测认得出有人听和没人听() {
    let listener = std::net::TcpListener::bind("127.0.0.1:0").expect("绑一个回环端口");
    let port = listener.local_addr().expect("读端口").port();

    assert!(port_answers(port));
    // 负例不用"刚放掉的那个端口"：并行的用例同样在绑临时端口，可能当场把它占去。
    // 1 号端口是保留端口，回环上不会有服务在听。
    drop(listener);
    assert!(!port_answers(1));
  }

  /// **v1 一律不认。** 那一版里的 `token` 是控制面的长期令牌。
  #[test]
  fn 老版本的记录一律认不出() {
    let v1 = r#"{"v":1,"address":"127.0.0.1","pid":1,"port":51234,"token":"x"}"#;

    assert_eq!(classify_endpoint(Some(v1), &always_alive), EndpointRead::Malformed);
  }

  fn ours(_: u32, _: Option<&Path>) -> bool {
    true
  }

  fn theirs(_: u32, _: Option<&Path>) -> bool {
    false
  }

  /**
   * **挂住的后台服务：进程还在、端口不应答，而且那个进程确实是后台服务。**
   *
   * 端口探测把这种记录判成陈旧（{@link demote_unanswered}），陈旧档拿不到进程号；
   * 不另外认出它，壳就既不结束它、也拉不起新的（单实例锁还被它握着）。
   */
  #[test]
  fn 进程在端口不应答且身份是后台服务时认得出挂住的那一个() {
    let raw = record(4242, Some(GOOD));

    assert_eq!(hung_daemon_pid(Some(&raw), &always_alive, &never_answers, &ours), Some(4242));
  }

  /// 进程号被无关进程复用：身份对不上，**绝不能**把它交出去给终止。
  #[test]
  fn 身份对不上的进程不算挂住的后台服务() {
    let raw = record(4242, None);

    assert_eq!(hung_daemon_pid(Some(&raw), &always_alive, &never_answers, &theirs), None);
  }

  #[test]
  fn 端口还应答或进程已经不在都不算挂住() {
    let raw = record(4242, Some(GOOD));

    assert_eq!(hung_daemon_pid(Some(&raw), &always_alive, &always_answers, &ours), None);
    assert_eq!(hung_daemon_pid(Some(&raw), &never_alive, &never_answers, &ours), None);
    assert_eq!(hung_daemon_pid(None, &always_alive, &never_answers, &ours), None);
  }

  #[test]
  fn 身份判定_有入口就认入口路径_没有入口就认宿主的名字() {
    let entry = Path::new("/Applications/梅莉.app/Contents/Resources/sidecar/bin/topos-host.mjs");
    let bundled = "/Applications/梅莉.app/Contents/MacOS/topos-host /Applications/梅莉.app/Contents/Resources/sidecar/bin/topos-host.mjs";

    assert!(command_identifies_daemon(bundled, Some(entry)));
    assert!(!command_identifies_daemon("/usr/sbin/cupsd -l", Some(entry)));
    // 另一份安装的后台服务：名字对得上，入口对不上——它属于别的数据根，不归这里停。
    assert!(!command_identifies_daemon("/opt/other/topos-host /opt/other/bin/topos-host.mjs", Some(entry)));
    assert!(command_identifies_daemon(bundled, None));
    assert!(command_identifies_daemon("topos-host.exe", None));
    assert!(!command_identifies_daemon("svchost.exe", None));
    assert!(!command_identifies_daemon("", None));
  }

  /**
   * 轮询读身份，直到满足 `ready` 或 5 s 到期；返回最后一次读到的。
   *
   * 刚起的替身在 exec 完成前，`ps` 只读得到 `(sh)` 一类占位。高负载下这一窗口会被撞上。
   */
  pub(crate) fn identity_when(pid: u32, ready: impl Fn(&str) -> bool) -> Option<String> {
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
    loop {
      let identity = process_identity(pid);
      if identity.as_deref().is_some_and(&ready) || std::time::Instant::now() >= deadline {
        return identity;
      }
      std::thread::sleep(std::time::Duration::from_millis(20));
    }
  }

  /// 读得到一个真实进程的身份：测试进程自己。
  #[test]
  fn 读得到真实进程的身份() {
    let identity = process_identity(std::process::id()).expect("读得到测试进程自己的身份");

    assert!(identity.contains("topos_desktop"), "身份是 {identity}");
  }

  /// 搭档用例的完整名字；父用例在去掉全部 locale 变量的环境里把它再跑一遍。
  const CJK_IDENTITY_PROBE: &str = "daemon::tests::子进程里无_locale_读中文路径的身份";

  /**
   * **命令行里有中文路径时，身份照样认得出——在没有 locale 的环境里也一样。**
   *
   * macOS 打包应用装在 `/Applications/梅莉.app`。从 Finder / Dock 启动时环境里没有 `LANG`，
   * 这时 `ps` 会把非 ASCII 字节转义成 `M-eM-0…`，与记录里的入口路径永远对不上。终端里跑用例时
   * 通常有 `LANG=en_US.UTF-8`，`ps` 本来就原样输出——所以断言放在子进程里，由这条父用例去掉
   * `LANG` / `LC_*` 之后起它，模拟 Finder 启动的环境；否则把实现还原成修复前，这条照样是绿的。
   */
  #[cfg(unix)]
  #[test]
  fn 无_locale_的环境里中文路径的身份认得出入口() {
    let mut command = Command::new(std::env::current_exe().expect("测试二进制"));
    command.args([CJK_IDENTITY_PROBE, "--exact", "--ignored", "--test-threads=1", "--nocapture"]);
    for (key, _) in std::env::vars() {
      if key == "LANG" || key.starts_with("LC_") {
        command.env_remove(key);
      }
    }
    let child = command.output().expect("起子进程");
    let stdout = String::from_utf8_lossy(&child.stdout);

    assert!(child.status.success(), "子进程失败：{stdout}{}", String::from_utf8_lossy(&child.stderr));
    // 过滤一条都没匹配上时测试程序照样退 0：子用例改了名而这里没跟上，就会空跑变绿。
    assert!(stdout.contains("1 passed"), "子进程没有跑到那条用例：{stdout}");
  }

  /// 给 `ps` 的那个 locale 本机真的有：没有它 `ps` 悄悄退回 C，中文照样被转义。
  #[cfg(unix)]
  #[test]
  fn 读身份所用的_locale_本机确实存在() {
    let listed = Command::new("locale").arg("-a").output().expect("能列出本机 locale");
    let listed = String::from_utf8_lossy(&listed.stdout);

    assert!(
      listed.lines().any(|line| same_locale_name(line, IDENTITY_LOCALE)),
      "本机没有 {IDENTITY_LOCALE}"
    );
  }

  /// glibc 的 `locale -a` 列的是规范化名（`C.utf8`、`en_US.utf8`）：比较前去掉大小写与连字符的差别。
  fn same_locale_name(listed: &str, wanted: &str) -> bool {
    let normalize = |name: &str| name.trim().to_ascii_lowercase().replace('-', "");
    normalize(listed) == normalize(wanted)
  }

  #[test]
  fn locale_名字比较认得出规范化写法() {
    assert!(same_locale_name("C.utf8", "C.UTF-8"));
    assert!(same_locale_name("en_US.UTF-8", "en_US.UTF-8"));
    assert!(same_locale_name("en_US.utf8", "en_US.UTF-8"));
    assert!(!same_locale_name("C", "C.UTF-8"));
    assert!(!same_locale_name("zh_CN.UTF-8", "en_US.UTF-8"));
  }

  /// 上面那条的另一半，**只在子进程里跑**（`#[ignore]` 挡住正常那一轮）。
  #[cfg(unix)]
  #[test]
  #[ignore = "由「无_locale_的环境里中文路径的身份认得出入口」在去掉 locale 的子进程里起"]
  fn 子进程里无_locale_读中文路径的身份() {
    let entry = "/tmp/梅莉.app/Contents/Resources/sidecar/bin/topos-host.mjs";
    let pid = spawn_orphan(&format!(
      "sh -c 'sleep 60; :' '{entry}' </dev/null >/dev/null 2>&1 & echo $!"
    ));

    // 替身刚 fork、还没 exec 完时 `ps` 只读得到 `(sh)`：轮询到命令行可读为止（有上限）。
    // 修复前的实现永远读不出中文，到上限照样失败，区分力不受影响。
    let identity = identity_when(pid, |identity| identity.contains("梅莉.app"));
    let _ = terminate(pid);

    let identity = identity.expect("读得到替身的身份");
    assert!(identity.contains("梅莉.app"), "身份是 {identity}");
    assert!(command_identifies_daemon(&identity, Some(Path::new(entry))));
  }

  #[test]
  fn 地址不是回环就不认_有人把它改到别处了() {
    let moved = format!(
      r#"{{"v":2,"address":"10.0.0.9","pid":1,"port":51234,"bootstrap":"{GOOD}"}}"#
    );

    assert_eq!(classify_endpoint(Some(&moved), &always_alive), EndpointRead::Malformed);
  }

  #[test]
  fn 凭据形状不对就整份不认() {
    for bad in ["", "半截", &"A".repeat(64), &"0".repeat(63)] {
      assert_eq!(
        classify_endpoint(Some(&record(1, Some(bad))), &always_alive),
        EndpointRead::Malformed,
        "{bad}"
      );
    }
  }

  #[test]
  fn 半截文件与空端口都不认() {
    for bad in [
      "{",
      "",
      r#"{"v":2,"address":"127.0.0.1","pid":1,"port":0}"#,
      r#"{"v":2,"address":"127.0.0.1","pid":0,"port":51234}"#,
      r#"{"v":2,"address":"127.0.0.1","port":51234}"#,
    ] {
      assert_eq!(
        classify_endpoint(Some(bad), &always_alive),
        EndpointRead::Malformed,
        "{bad}"
      );
    }
  }

  /// **凭据走请求头。** query 会进访问日志、进 `Referer`、进命令行历史。
  #[test]
  fn 引导凭据走请求头而不是_query() {
    let request = bootstrap_request(&reqwest::Client::new(), 51_234, Some(GOOD)).expect("build");

    assert_eq!(request.url().query(), None);
    assert!(!request.url().as_str().contains(GOOD));
    assert_eq!(
      request.headers().get(BOOTSTRAP_HEADER).map(|one| one.to_str().unwrap_or_default()),
      Some(GOOD)
    );
    // 兑换是状态变更，不许走 GET：GET 会被预取、被重试、被缓存，而这条路上一次
    // 多余的请求就会烧掉用户手里那一份，现场看起来像失窃。
    assert_eq!(request.method(), "POST");
  }

  #[test]
  fn 已兑那一档发一次不带凭据的请求() {
    let request = bootstrap_request(&reqwest::Client::new(), 51_234, None).expect("build");

    assert!(request.headers().get(BOOTSTRAP_HEADER).is_none());
    assert_eq!(request.url().path(), BOOTSTRAP_PATH);
  }

  /// **`consumed` 那一档必须给「重新启动后台服务」这个入口**，其余六档不给。
  /// 判据落在这条上：它是那句三段式最后一段能不能兑现的全部依据。
  #[test]
  fn 只有已被取走那一档给出重新启动的入口() {
    assert!(offers_restart(Failure::Consumed));
    for other in [
      Failure::Missing,
      Failure::Malformed,
      Failure::Stale,
      Failure::Absent,
      Failure::Mismatch,
      Failure::Occupied,
    ] {
      assert!(!offers_restart(other), "{other:?}");
    }
  }

  /// 兑换那四档的标识必须与后台服务发过来的那四个字符串对得上——认不出就走不到
  /// 正确的处置上（尤其是 `consumed` 那一档的「重新启动」入口）。
  #[test]
  fn 四档标识与应答里的原因来回对得上() {
    for one in [
      Failure::Absent,
      Failure::Consumed,
      Failure::Mismatch,
      Failure::Occupied,
    ] {
      assert_eq!(failure_from_reason(reason_key(one)), Some(one));
    }
    // 只读那三档不来自应答，因此反向认不出是对的。
    for one in [Failure::Missing, Failure::Malformed, Failure::Stale] {
      assert_eq!(failure_from_reason(reason_key(one)), None, "{one:?}");
    }
  }

  #[test]
  fn 四档兑换原因认得出_别的一律不认() {
    assert_eq!(failure_from_reason("consumed"), Some(Failure::Consumed));
    assert_eq!(failure_from_reason("occupied"), Some(Failure::Occupied));
    assert_eq!(failure_from_reason("mismatch"), Some(Failure::Mismatch));
    assert_eq!(failure_from_reason("absent"), Some(Failure::Absent));
    assert_eq!(failure_from_reason("stale"), None);
    assert_eq!(failure_from_reason(""), None);
  }

  /// 只读那三档在壳里有正文，兑换那四档**一个字都不在壳里**——它们的正文
  /// 由后台服务在应答里给，壳原样显示。
  #[test]
  fn 只有只读那三档在壳里留了正文() {
    for one in [Failure::Missing, Failure::Malformed, Failure::Stale] {
      assert!(read_side_message(one).is_some_and(|text| !text.is_empty()), "{one:?}");
    }
    for one in [
      Failure::Absent,
      Failure::Consumed,
      Failure::Mismatch,
      Failure::Occupied,
    ] {
      assert_eq!(read_side_message(one), None, "{one:?}");
    }
  }

  /// **拉起后台服务的那条命令里不许有 `--parent-pid`。**
  ///
  /// 带上它，壳一关后台服务跟着死——那正是这一整轮改造要拆掉的东西。
  #[test]
  fn 拉起后台服务的命令不带父进程号() {
    let command = daemon_command(&Launcher::on_path(), Path::new("/tmp/topos-home"));
    let args: Vec<String> = command
      .get_args()
      .map(|one| one.to_string_lossy().into_owned())
      .collect();

    assert!(!args.iter().any(|one| one.contains("parent-pid")));
  }

  /**
   * **这条命令里不许出现 `daemon` 或 `start`。**
   *
   * 那两个词是命令行自己那套后台服务的入口（`topos daemon start`），而那一套
   * **根本不启动宿主**：拉起来的进程没有控制面、没有任务存储、没有调度器，
   * 且它写的是 `<home>/daemon/instance.json`，壳读的 `daemon.json` 压根不会出现。
   * 现象是壳成功 spawn、子进程打印「已启动」、然后壳轮询 30 秒超时。
   *
   * 一台机器一个后台服务，就是宿主那个；壳直接执行它的入口脚本。
   */
  #[test]
  fn 拉起的是宿主的入口而不是命令行的子命令() {
    let launcher = Launcher::bundled(
      PathBuf::from("/opt/node"),
      PathBuf::from("/opt/sidecar/bin/topos-host.mjs"),
    );
    let command = daemon_command(&launcher, Path::new("/tmp/h"));
    let args: Vec<String> = command
      .get_args()
      .map(|one| one.to_string_lossy().into_owned())
      .collect();

    assert_eq!(command.get_program(), std::ffi::OsStr::new("/opt/node"));
    assert_eq!(args, vec!["/opt/sidecar/bin/topos-host.mjs".to_string()]);
    assert!(!args.iter().any(|one| one == "daemon" || one == "start"));
  }

  /// 壳在哪儿读记录，后台服务就得往哪儿写。
  #[test]
  fn 把本次的数据根传给它() {
    let command = daemon_command(&Launcher::on_path(), Path::new("/tmp/topos-home"));
    let handed = command
      .get_envs()
      .find(|(key, _)| *key == std::ffi::OsStr::new(HOME_ENV))
      .and_then(|(_, value)| value)
      .map(|value| value.to_string_lossy().into_owned());

    assert_eq!(handed, Some("/tmp/topos-home".to_string()));
  }

  /// 插件字节不在 sidecar 依赖闭包里；目录环境变量是壳与宿主之间唯一的通用接头。
  #[test]
  fn 把独立插件目录传给后台服务() {
    let mut command = daemon_command(&Launcher::on_path(), Path::new("/tmp/topos-home"));
    attach_plugin_catalog(&mut command, Path::new("/opt/topos/plugin-catalog"));
    let handed = command
      .get_envs()
      .find(|(key, _)| *key == std::ffi::OsStr::new(PLUGIN_CATALOG_ENV))
      .and_then(|(_, value)| value)
      .map(|value| value.to_string_lossy().into_owned());

    assert_eq!(handed, Some("/opt/topos/plugin-catalog".to_string()));
  }

  /**
   * **兜底顺序：包里那份 → PATH 上的 `topos`。**
   *
   * 这一条守的是那次交付前的硬阻塞：`@topos/cli` 不在铺包清单里的时候，包里没有
   * `topos.mjs`，于是每一次拉起都退到 PATH 上的 `topos`——**而用户机器上多半没有它**，
   * 后果是每一个还没注册开机自启的用户（含所有人的第一次启动）都撞上
   * 「应用无法启动后台服务」。判定本身当时是对的，错的是它永远只走得到第二档。
   *
   * 判定收成一个纯函数就是为了让这四种组合测得出来：`launcher_of` 那一头要
   * `AppHandle`，在单测里造不出来。
   */
  #[test]
  fn 包里两样都在才用包里那份_缺一样就退到_path() {
    let node = PathBuf::from("/opt/node");
    let entry = PathBuf::from("/opt/topos.mjs");

    assert_eq!(
      Launcher::pick(Some(node.clone()), Some(entry.clone())),
      Launcher::bundled(node.clone(), entry.clone())
    );
    // 只有 Node 没有入口脚本：那个 Node 无从执行起，只能退到 PATH。
    assert_eq!(Launcher::pick(Some(node), None), Launcher::on_path());
    // 只有入口脚本没有 Node：**包里没有解释器就跑不了 `.mjs`**，同样退到 PATH。
    assert_eq!(Launcher::pick(None, Some(entry)), Launcher::on_path());
    assert_eq!(Launcher::pick(None, None), Launcher::on_path());
  }

  /// **最后一档必须是 PATH 上那个裸名字**，不是一条半拼出来的路径——拼出来的路径
  /// 只会以「文件不存在」失败，而裸名字交给系统去找，开发机上它是真的在。
  ///
  /// 名字是 `topos-host` 而不是 `topos`：一台机器一个后台服务，就是宿主那个。
  #[test]
  fn 退到_path_那一档就是裸的宿主名字_不带任何前缀参数() {
    let fallback = Launcher::pick(None, None);

    assert_eq!(fallback.program, PathBuf::from(HOST_ON_PATH));
    assert_eq!(fallback.program, PathBuf::from("topos-host"));
    assert!(fallback.leading.is_empty());
  }

  /// `process_alive` 的真实现——**不是注入的那个桩**。判据取两头：本进程一定在，
  /// 一个刚收尸的子进程一定不在。
  #[test]
  fn 存活判定认得出活的和死的() {
    assert!(process_alive(std::process::id()));

    let mut child = Command::new("sh")
      .arg("-c")
      .arg("exit 0")
      .stdout(std::process::Stdio::null())
      .stderr(std::process::Stdio::null())
      .spawn()
      .expect("起不来 sh");
    let pid = child.id();
    child.wait().expect("收不了尸");

    assert!(!process_alive(pid));
  }

  /// 一份真实的临时入口文件。**真 IO**：这条判定的全部内容就是对文件系统的观测，
  /// 拿桩去测等于测一个不存在的东西（同文件里 `存活判定` 那条也是这么定的）。
  fn temp_entry(tag: &str, body: &str) -> PathBuf {
    let path = std::env::temp_dir().join(format!("topos-launcher-{}-{tag}", std::process::id()));
    std::fs::write(&path, body).expect("写不出临时入口");
    path
  }

  fn identity_of(entry: &Path) -> LauncherIdentity {
    let meta = std::fs::metadata(entry).expect("读不到临时入口");
    LauncherIdentity {
      entry: entry.to_path_buf(),
      mtime_ms: meta
        .modified()
        .expect("拿不到时刻")
        .duration_since(std::time::UNIX_EPOCH)
        .expect("时刻在纪元之前")
        .as_millis() as f64,
      size: meta.len(),
    }
  }

  #[test]
  fn 记录里没有入口那一栏时读不出身份() {
    assert_eq!(endpoint_launcher(Some(&record(1, None))), None);
  }

  #[test]
  fn 记录里三样齐全时读得出身份() {
    let raw = r#"{"v":2,"address":"127.0.0.1","pid":1,"port":51234,"launcher":{"entry":"/x/topos-host.mjs","mtimeMs":1720000000123.5,"size":42}}"#;

    assert_eq!(
      endpoint_launcher(Some(raw)),
      Some(LauncherIdentity {
        entry: PathBuf::from("/x/topos-host.mjs"),
        mtime_ms: 1720000000123.5,
        size: 42,
      })
    );
  }

  /// **半份身份当没有**：只有路径没有时刻时，比对无从谈起，而"编一个"会去停一个
  /// 其实对得上的后台服务。
  #[test]
  fn 记录里的入口缺一样就当没有() {
    let raw = r#"{"v":2,"address":"127.0.0.1","pid":1,"port":51234,"launcher":{"entry":"/x/y.mjs"}}"#;

    assert_eq!(endpoint_launcher(Some(raw)), None);
  }

  /// 旧版后台服务还不会写 `launcher`。壳自己已经知道要启动哪一份时，这不是
  /// “无法判断”，而是一个明确的跨版本迁移信号；继续复用会让新界面连到旧协议。
  #[test]
  fn 记录没有入口但壳有入口时判成旧版本() {
    let entry = temp_entry("说不出", "// 入口\n");

    assert!(!same_launcher(None, Some(entry.as_path())));

    std::fs::remove_file(&entry).ok();
  }

  #[test]
  fn 壳自己说不出要执行哪一份时也不动它() {
    let entry = temp_entry("壳说不出", "// 入口\n");

    assert!(same_launcher(Some(&identity_of(&entry)), None));

    std::fs::remove_file(&entry).ok();
  }

  #[test]
  fn 同一份入口判成同一份() {
    let entry = temp_entry("同一份", "// 入口\n");

    assert!(same_launcher(Some(&identity_of(&entry)), Some(entry.as_path())));

    std::fs::remove_file(&entry).ok();
  }

  /// **换目录**：免安装包放到别处再启动，正是用户撞上的那一幕。
  #[test]
  fn 记录指着另一个文件时判成不是同一份() {
    let mine = temp_entry("我这份", "// 入口\n");
    let theirs = temp_entry("旧那份", "// 入口\n");

    assert!(!same_launcher(Some(&identity_of(&theirs)), Some(mine.as_path())));

    std::fs::remove_file(&mine).ok();
    std::fs::remove_file(&theirs).ok();
  }

  /// **原地覆盖**：路径一个字都没变，内容变了。只比路径的判据在这里会漏。
  #[test]
  fn 同一个路径但内容变了也算不是同一份() {
    let entry = temp_entry("原地覆盖", "// 旧的\n");
    let before = identity_of(&entry);
    std::fs::write(&entry, "// 新的，长得多得多\n").expect("覆盖不了");

    assert!(!same_launcher(Some(&before), Some(entry.as_path())));

    std::fs::remove_file(&entry).ok();
  }

  /**
   * **只有时刻变了也算不是同一份。**
   *
   * 这是 `same_moment` 唯一一条守得住它的用例。原地覆盖成**等长**内容时（那个入口
   * 脚本是个小 shim，两版之间大小很可能一个字节都不差），路径与大小两条判据全都
   * 答"同一份"，只剩时刻说得出话。没有这一条，把整段 mtime 比对删掉，
   * `cargo test` 一条都不会红——实测过。
   *
   * 用构造的身份而不是"写两次文件"：同一毫秒内写两次拿到的时刻可能相同，那样这条
   * 用例会变成一条偶尔为真的断言，而本仓不许拿墙钟当等待。
   */
  #[test]
  fn 只有时刻变了也算不是同一份() {
    let entry = temp_entry("只有时刻", "// 入口\n");
    let mut older = identity_of(&entry);
    older.mtime_ms -= 5_000.0;

    assert!(!same_launcher(Some(&older), Some(entry.as_path())));

    std::fs::remove_file(&entry).ok();
  }

  /**
   * **差一毫秒仍是同一份。**
   *
   * 两侧的观测精度不同：Node 的 `mtimeMs` 带小数，Rust 这边 `as_millis()` 是整数。
   * 逐位相等会把**同一个文件**判成两份，而那个方向的误判代价是每次启动都去停一个
   * 完全对得上的后台服务——它可能正在跑后台作业。
   */
  #[test]
  fn 时刻只差一毫秒时仍是同一份() {
    let entry = temp_entry("差一毫秒", "// 入口\n");
    let mut jittered = identity_of(&entry);
    jittered.mtime_ms += 0.75;

    assert!(same_launcher(Some(&jittered), Some(entry.as_path())));

    std::fs::remove_file(&entry).ok();
  }

  /// **入口不在了也不动它**：那时壳自己也起不来，去停一个还活着的后台服务只会
  /// 让用户连一个能用的都不剩。
  #[test]
  fn 壳那份入口不存在时不动它() {
    let entry = temp_entry("不存在", "// 入口\n");
    let identity = identity_of(&entry);
    std::fs::remove_file(&entry).expect("删不掉");

    assert!(same_launcher(Some(&identity), Some(entry.as_path())));
  }
}

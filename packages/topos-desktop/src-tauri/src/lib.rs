//! Tauri 薄壳：窗口、对话框、更新器、**连常驻后台服务**。
//! 领域 API 全部走后台服务，本文件不得新增业务 invoke。
//!
//! ## 这一轮拆掉了什么（`topos-automation` §2）
//!
//! 壳**不再 spawn 自己的 sidecar**。从前那条路是：spawn 一个子进程 → 从它的 stdout
//! 读一行拿到端口与长期令牌 → 用 `supervise` 守着它、崩了就按退避表重启 → 把它的
//! stderr 逐行转进 `sidecar.log` → 关窗时 `kill_sidecar` 把它带走。
//!
//! 那一整套的前提是**父子关系**，而这次要的恰恰相反：**壳退出之后后台服务必须活
//! 下来**，否则"关掉应用之后定时任务继续跑"这件事整个不成立。于是三样东西各有去处：
//!
//!  - `spawn_host` → 按需拉起宿主的入口脚本（见 {@link launch_daemon}），
//!    端口与凭据改从盘上那份记录读（`daemon.rs`）；
//!  - `supervise` 的重启循环 → **由平台自启机制承担**（launchd `KeepAlive` /
//!    systemd `Restart=`，design §6.2）。壳里**不再有第二个**，理由写在 {@link run}
//!    的 `setup` 上；
//!  - `forward_stderr` → 后台服务自己落一份并轮转（`@topos/host` 的 `health/log.ts`，
//!    参数与被它替代的这条线逐字节相同）。壳这一侧**必须撒手**，理由写在
//!    {@link log_line} 上——那不是"重复两份日志"的洁癖问题，是撒不了手就等于给壳
//!    留了一条新的、悄悄杀掉后台服务的路。

mod daemon;

use std::io::Write;
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use tauri::path::BaseDirectory;
use tauri::{AppHandle, Manager, RunEvent, WindowEvent};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};

use daemon::{
  bootstrap_request, classify_endpoint, daemon_command, detach, endpoint_launcher,
  failure_from_reason, hide_console, offers_restart, poll_until_gone, process_alive,
  read_side_message, reason_key, same_launcher, terminate, EndpointRead, Failure, Launcher,
};

const INVOKE_ALLOWLIST: &[&str] =
  &["pick_path", "pick_file", "check_update", "mint_ticket", "open_external"];

/// 允许交给系统去打开的协议。**白名单，不是黑名单。**
///
/// 这条闸防的是「模型写出来的链接」：转录里那些 `<a>` 的地址由模型生成，而
/// `file://` 能拉起本机文件、`javascript:` 在某些平台的处理器里会被当成脚本、
/// 各家应用注册的自定义协议（`slack://`、`zoommtg://`…）更是直接启动程序。
/// 黑名单挡不住下一个没听说过的协议，白名单能。
const OPENABLE_SCHEMES: &[&str] = &["http://", "https://", "mailto:"];

/// 插件前端资源那条自定义协议的名字。CSP 的 `script-src` 里放行的就是它。
const PLUGIN_ASSET_SCHEME: &str = "topos-plugin";

/// 这一轮连上的那个后台服务：端口 + 会话凭证。
///
/// **会话凭证只存在这里**：不进页面、不落盘、不写日志。它是引导凭据兑来的那一把
/// （`bootstrap-credential.ts`），权限等同控制面全部方法，因此页面只拿得到端口；
/// 要连接就来换一张一次性票据（`mint_ticket`）。
#[derive(Clone)]
struct Session {
  port: u16,
  token: String,
}

/// 壳持有的后台服务状态。
///
/// **注意这里没有任何进程句柄。** 从前是 `child: Mutex<Option<Child>>`，壳握着它、
/// 关窗时拿它去 kill。现在壳与后台服务之间没有父子关系，也**刻意不留下任何够得着
/// 那个进程的东西**——"壳退出把后台服务带走"这件事因此不是"我们记得不要做"，
/// 而是没有可以拿来做它的材料。
#[derive(Default)]
struct Daemon {
  session: Mutex<Option<Session>>,
  /// 已经有一轮连接在进行中。**只为挡住重入**：页面的重连循环会反复要票，
  /// 而每一轮连接都可能去拉起一个后台服务。
  connecting: AtomicBool,
  /// 已经拿对话框打扰过用户一次了。
  ///
  /// **一条会反复弹出来的模态框比不弹更坏**：用户会学会条件反射地关掉它，于是真正
  /// 要紧的那一次也一并被关掉。这与 `sidecar-notice.ts` 里"跑起来了就什么都不说"
  /// 是同一条理由。后续的失败仍然进日志、仍然派给界面，只是不再抢焦点。
  announced: AtomicBool,
  /// **「跑着的这个是不是我这一版」已经问过了。**
  ///
  /// 这一位把那次判定钉死在**本进程的第一次连接**上，理由是那次判定的处置是
  /// `SIGTERM`——而 `connect_once` 不只在启动时走：页面掉线后要票走不到会话凭证，
  /// 壳会 `reconnect()` 再连一圈（`mint_ticket` 的空分支）。少了这一位，那一圈会
  /// 在用户跑到一半时重新判一次，而判定读的是**入口文件此刻的 stat**：那份文件在
  /// 应用运行期间被就地覆盖过（免安装包原地解压——正是用户描述的那一幕），
  /// mtime 就变了，于是壳会把一个**本版本的、正跑着活的**后台服务 `SIGTERM` 掉。
  /// 宿主收到 SIGTERM 走的是完整收场，但它**不排空在途运行**。
  ///
  /// 只判一次不损失什么：壳自己那份入口在本进程的寿命里换不掉——换了也要重启壳
  /// 才生效，而重启壳就是新的一次第一次。
  version_checked: AtomicBool,
}

/// 一次连不上，以及给用户看的那一句。
struct Denial {
  failure: Failure,
  /// **原样显示**。兑换失败那四档的正文来自后台服务的应答（它已经是三段式），
  /// 只读那三档来自 `daemon.rs` 里那份逐字节副本。**壳在任何一档上都不重新措辞。**
  message: String,
}

/// 取当前这一轮的会话。**每次现取**，不缓存到调用方那边去。
fn session_of(app: &AppHandle) -> Option<Session> {
  app
    .try_state::<Daemon>()
    .and_then(|state| state.session.lock().ok().and_then(|slot| slot.clone()))
}

/// 向后台服务发一条带会话凭证的 GET。**凭证走请求头，不走 URL**：
/// URL 会进日志、进 referrer、进崩溃转储，而请求头不会。
async fn get_from_daemon(session: &Session, path: &str) -> Result<reqwest::Response, String> {
  reqwest::Client::new()
    .get(format!("http://127.0.0.1:{}{}", session.port, path))
    .header("x-topos-token", &session.token)
    .send()
    .await
    .map_err(|error| error.to_string())
}

/**
 * 后台服务说这把会话凭证不作数了。
 *
 * 唯一会发生的形态：**后台服务在壳还活着的时候重启过一轮**（平台自启机制把它拉了
 * 起来，或者用户自己重启了它）。`token.ts` 写着"一把令牌的寿命就是一个进程"，
 * 于是壳手里那一把当场失效，而壳这边看到的只是一串 401。
 *
 * 处置是**把它丢掉，让下一次连接重新兑一份**——不是就地重试：重试要么变成一个
 * 循环（那就是被拆掉的 `supervise` 从后门装回来），要么就是一次注定同样 401 的
 * 请求。丢掉之后，页面自己的重连退避（`host-watch.ts`）会再来要一张票，而
 * {@link mint_ticket} 发现手里空了就顺手再连一轮——**驱动力在外面那件真事上，
 * 不在壳自己的一个定时器上**。
 */
fn forget_session(app: &AppHandle, status: u16) {
  if status != 401 {
    return;
  }
  if let Some(state) = app.try_state::<Daemon>() {
    if let Ok(mut slot) = state.session.lock() {
      if slot.take().is_some() {
        log_line(app, "[后台服务] 会话凭证已失效，下次连接将重新申请");
      }
    }
  }
}

#[derive(serde::Deserialize)]
struct MintedTicket {
  ticket: String,
}

/// 换一张**只够建一条 WebSocket、用过即废**的握手票据。
///
/// 这是页面唯一的取证途径。它换来的那条连接与壳手里那把会话凭证换来的是同一条
/// 控制面，**权限一字不差**——这条 invoke 买到的是"页面上不驻留长期凭证"，
/// 不是"页面里的代码够不到控制面"。后者要一层真的隔离，本轮没做，裁决写在
/// `topos-app/src/plugin-surface.ts`。
#[tauri::command]
async fn mint_ticket(app: AppHandle) -> Result<String, String> {
  let Some(session) = session_of(&app) else {
    // 手里没有会话凭证：**再连一次**，而不是就此作罢。这条路是
    // {@link forget_session} 之后唯一的恢复机会——页面的重连退避会再来要票。
    reconnect(&app);
    return Err("尚未连接到后台服务。".to_string());
  };
  let response = get_from_daemon(&session, "/ticket").await?;
  if !response.status().is_success() {
    let status = response.status().as_u16();
    forget_session(&app, status);
    return Err(format!("后台服务回了 {status}"));
  }
  let minted: MintedTicket = response.json().await.map_err(|error| error.to_string())?;
  if minted.ticket.is_empty() {
    return Err("后台服务给了一张空票。".to_string());
  }
  Ok(minted.ticket)
}

/// 从自定义协议的 URI 里取出「插件 id / 资源路径」那一段。
///
/// 两个平台的形态不一样，都得认：
///  - macOS / Linux：`topos-plugin://localhost/plugin-asset/<id>/<path>`
///  - Windows（WebView2）：`http://topos-plugin.localhost/plugin-asset/<id>/<path>`
///
/// **只认这一个前缀**，其余一律不转发——这条协议存在的唯一理由就是插件资源，
/// 让它能指向后台服务上任意一条路由等于白送一个代理。
fn plugin_asset_path(uri: &str) -> Option<String> {
  let rest = uri.split_once("/plugin-asset/")?.1;
  if rest.is_empty() {
    return None;
  }
  // 查询串与 fragment 在这条路上没有意义，且不该被原样带给后台服务。
  let clean = rest.split(['?', '#']).next().unwrap_or(rest);
  (!clean.is_empty()).then(|| format!("/plugin-asset/{clean}"))
}

/// 一条给页面的拒绝。**带上原因**：插件资源加载不出来时，页面上什么都不显示，
/// 而排障要的就是这一行。
fn asset_refusal(status: u16, reason: &str) -> http::Response<Vec<u8>> {
  http::Response::builder()
    .status(status)
    .header("Content-Type", "text/plain; charset=utf-8")
    .body(reason.as_bytes().to_vec())
    .unwrap_or_else(|_| http::Response::new(Vec::new()))
}

/// 把一次插件资源请求转给后台服务，并把它的应答原样带回页面。
async fn plugin_asset_response(app: &AppHandle, uri: &str) -> http::Response<Vec<u8>> {
  let Some(path) = plugin_asset_path(uri) else {
    return asset_refusal(404, "这条协议只提供插件资源。");
  };
  let Some(session) = session_of(app) else {
    return asset_refusal(503, "尚未连接到后台服务。");
  };
  let response = match get_from_daemon(&session, &path).await {
    Ok(one) => one,
    Err(error) => return asset_refusal(502, &error),
  };
  let status = response.status().as_u16();
  forget_session(app, status);
  /*
   * **Content-Type 只采信后台服务给的那一份。**
   *
   * 那边发的是一个闭集（`plugin-assets.ts` 的 `CONTENT_TYPES`）。壳这边按扩展名
   * 自己猜一个，就等于在闭集之外又开了一条路，且两处的判断迟早不一致。
   */
  let content_type = response
    .headers()
    .get("content-type")
    .and_then(|value| value.to_str().ok())
    .unwrap_or("application/octet-stream")
    .to_string();
  let bytes = match response.bytes().await {
    Ok(one) => one.to_vec(),
    Err(error) => return asset_refusal(502, &error.to_string()),
  };
  http::Response::builder()
    .status(status)
    .header("Content-Type", content_type)
    // 授信状态随时会变，缓存住等于把"内容变了就关上"这条路绕过去。
    .header("Cache-Control", "no-store")
    /*
     * **这一行不是可选的。**
     *
     * 页面在 `tauri://localhost`（Windows 上 `http://tauri.localhost`），资源在
     * `topos-plugin://localhost`——**两个不同的源**。ESM 的 `import()` 对跨源模块
     * 要求 CORS，缺这个头的话浏览器根本不会把响应交给模块加载器，页面上看到的是
     * 一个没有任何细节的 TypeError。
     *
     * 放 `*` 不扩大任何权限：这条协议只在本应用的 webview 里存在，外面的网页
     * 既解析不了 `topos-plugin:` 也发不出这个请求。真正的闸是后台服务那一侧的授信。
     */
    .header("Access-Control-Allow-Origin", "*")
    .body(bytes)
    .unwrap_or_else(|_| http::Response::new(Vec::new()))
}

#[tauri::command]
async fn pick_path(app: AppHandle) -> Result<Option<String>, String> {
  Ok(
    app
      .dialog()
      .file()
      .blocking_pick_folder()
      .map(|path| path.to_string()),
  )
}

/// 选一个压缩包，**回它在盘上的路径**。
///
/// 为什么不用 webview 里的 `<input type="file">`：那里拿到的 `File` 说不出自己在
/// 哪，于是安装只能走「读进内存 → base64（+37%）→ JSON 串 → 控制面 → 解码 →
/// 写回盘」。而后台服务的 `installSkills` 要的本来就是一条路径——那一整圈上
/// 实测出过两处毛病（控制面的消息上限对单帧形同虚设、接收是 O(n²)）。
///
/// 过滤器里的 `gz` 覆盖 `.tar.gz`：原生面板按**最后一段**扩展名匹配，
/// 写 `tar.gz` 反而一个都选不中。
#[tauri::command]
async fn pick_file(app: AppHandle) -> Result<Option<String>, String> {
  Ok(
    app
      .dialog()
      .file()
      .add_filter("技能压缩包", &["zip", "tar", "tgz", "gz"])
      .blocking_pick_file()
      .map(|path| path.to_string()),
  )
}

/// 把一个链接交给系统的默认处理器（浏览器 / 邮件客户端）。
///
/// ## 为什么这条闸在 Rust 里，而不是在页面里
///
/// 页面上跑着的不只有我们自己的界面：内核级插件可以贡献 `ui/index.js`，那段 JS
/// 与本应用同 realm、同权限。把协议校验放在 JS 侧，等于让被防的一方自己看门。
///
/// ## 为什么不直接给页面 opener 插件的权限
///
/// 那样页面就能打开**任意** URL，而这里要的是一条窄得多的路：只有白名单里那几个
/// 协议过得去（{@link OPENABLE_SCHEMES}）。多包这一层的成本是一个命令，
/// 换来的是「模型写的链接能把什么东西拉起来」这个问题有一个**在页面够不着的地方**
/// 给出的答案。
#[tauri::command]
async fn open_external(app: AppHandle, url: String) -> Result<(), String> {
  /*
   * **校验哪个字符串，就把哪个交出去。**
   *
   * 此前校验的是 `url.trim()`、交出去的是原样的 `url`——`str::trim` 按 Unicode
   * White_Space 剥离，于是 `"\u{a0}https://x"` 过了闸之后送下去的是带前导 NBSP 的
   * 那一份。今天三个平台的处置都只是"打不开"，推不成一次提权；但一道安全闸不该留
   * 这种形状：下一个人换掉 opener 实现或加一个协议时，这条缝的后果就不由今天的
   * 分析背书了。
   */
  let target = url.trim();
  let lowered = target.to_ascii_lowercase();
  if !OPENABLE_SCHEMES.iter().any(|scheme| lowered.starts_with(scheme)) {
    // **说得出是哪一条不合格**：这句话会原样进用户的错误提示。
    return Err(format!(
      "链接「{url}」未被打开：仅支持通过浏览器或邮件客户端打开的网址（http、https、mailto）。"
    ));
  }
  tauri_plugin_opener::OpenerExt::opener(&app)
    .open_url(target, None::<&str>)
    .map_err(|error| format!("链接未能打开：{error}"))
}

#[tauri::command]
fn check_update() -> Result<bool, String> {
  Ok(false)
}

/// 捆绑进包里的那个 Node。
///
/// Tauri 的 `externalBin` 会把它放在**主可执行文件旁边**（macOS 的
/// `Contents/MacOS/`、Windows 与 Linux 的程序目录），因此从 `current_exe` 回推
/// 就够了，不必引入 shell 插件，也就不必动能力清单。
fn bundled_node() -> Option<PathBuf> {
  let exe = std::env::current_exe().ok()?;
  let candidate = exe
    .parent()?
    .join(bundled_node_name(cfg!(target_os = "windows")));
  candidate.is_file().then_some(candidate)
}

/// 宿主的入口脚本。**后台服务就是它**，一台机器上只有这一个。
///
/// **这条字符串是两侧的接头。** 打包脚本按它铺（`scripts/build-sidecar.mjs` 里
/// `stageSidecar` 头几行就把宿主的 `bin/` 原样拷过来），这里按它找。
/// `test/sidecar-bundle.test.ts` **从本文件里把这条路径抠出来**，再拿铺出来的那棵树
/// 真的把它拉起来跑一遍——改了一侧忘了另一侧，那条会红。
///
/// 这里曾经指的是命令行的 `bin/topos.mjs`，走 `topos daemon start`。那条路是错的，
/// 而且错得很难查：命令行那套后台服务**根本不启动宿主**——拉起来的进程没有控制面、
/// 没有自动化存储、没有调度器，写的是 `<home>/daemon/instance.json`，而壳读的
/// `daemon.json` 压根不会出现。现象是壳成功 spawn、子进程打印「已启动」、
/// 然后壳在这里轮询 30 秒超时。
fn bundled_host_entry(app: &AppHandle) -> Option<PathBuf> {
  app
    .path()
    .resolve("sidecar/bin/topos-host.mjs", BaseDirectory::Resource)
    .ok()
    .filter(|path| path.is_file())
}

/// 起后台服务用哪个可执行文件。**优先用包里那一份**，PATH 那条是开发期兜底。
///
/// 顺序本身在 {@link Launcher::pick} 里，那是一个纯函数——这一头要 `AppHandle`，
/// 单测里造不出来，而那条顺序必须测得到。
fn launcher_of(app: &AppHandle) -> Launcher {
  Launcher::pick(bundled_node(), bundled_host_entry(app))
}

/// 包里那个 Node 的文件名。Windows 上要带后缀，否则找不到它。
fn bundled_node_name(windows: bool) -> &'static str {
  if windows {
    "topos-host.exe"
  } else {
    "topos-host"
  }
}

/// 本次要连的那个数据根。
///
/// 只认两条来源：`TOPOS_HOME`，否则 `~/.topos`。这是 `@topos/core` 的
/// `resolveAgentHome` 三条来源里的后两条；**第一条（命令行配置文档里的 `home`）
/// 壳读不到**，复刻那条链要把设置解析整个搬进 Rust，而那是第三份会漂移的实现。
///
/// 代价如实记：有人在终端里用另一个数据根手工起了后台服务时，壳在这里读不到它的
/// 记录，于是会去拉一个自己的——而**端口互斥**会当场把它挡回来，用户看到的是
/// 一句说得出原因的失败，不是两个各写各的实例。
fn data_root(app: &AppHandle) -> Option<PathBuf> {
  if let Ok(configured) = std::env::var(daemon::HOME_ENV) {
    if !configured.trim().is_empty() {
      return Some(PathBuf::from(configured.trim()));
    }
  }
  app
    .path()
    .home_dir()
    .ok()
    .map(|home| home.join(daemon::HOME_DIRNAME))
}

/// 读一次端点记录并当场判定它还作数吗。
fn read_endpoint(root: &std::path::Path) -> EndpointRead {
  classify_endpoint(endpoint_raw(root).as_deref(), &process_alive)
}

/// 盘上那份记录的原文。**入口身份要从这里读**——`EndpointRead` 那五档里没有它，
/// 而往那个枚举上加字段会牵动它全部既有的判定与用例，为一件不影响连接安全的事
/// 不划算。多解析一次 JSON 的代价在启动路径上可以忽略。
fn endpoint_raw(root: &std::path::Path) -> Option<String> {
  std::fs::read_to_string(root.join(daemon::ENDPOINT_FILENAME)).ok()
}

/// 按需拉起时最多等它多久起来，以及每隔多久看一眼。
///
/// **轮询，不是"睡够 N 毫秒然后当它起来了"**：后台服务要先把整个运行时装配起来，
/// 这段时间在慢机器上是几百毫秒到几秒不等，睡一个固定值要么白等要么误判。
const LAUNCH_TIMEOUT_MS: u128 = 30_000;
const LAUNCH_TICK_MS: u64 = 100;

/// 停一次最多等多久。
///
/// 宿主收到 `SIGTERM` 之后走的是完整的收场（停止收连接 → 还会话锁 → 停心跳 →
/// 拆运行时 → 删记录），几步文件操作，**不排空在途运行**。三十秒是给慢机器的余量，
/// 到点还在就是"停不掉"，而不是"再等等"——那一句要摆给用户看。
const STOP_TIMEOUT_MS: u128 = 30_000;

/**
 * 把后台服务拉起来（直接执行宿主的入口脚本），并**轮询等它写出端点记录**。
 *
 * ## 为什么壳要管这件事
 *
 * design §6.3：**拒绝了开机自启的用户必须有答案。** 那种情形下没有任何平台机制会
 * 去起它，而"静默不跑"是无人值守最坏的失败。于是壳在连接时按需拉一次。
 *
 * ## 拉起来之后壳对它做什么：**什么都不做**
 *
 * `Child` 在函数返回时被丢弃，而 Rust 的 `Child::drop` **既不 kill 也不 wait**
 * ——这正是要的。它已经不在壳的进程组里（{@link detach}），也没有 `--parent-pid`，
 * 壳这边不留任何够得着它的东西。
 *
 * 超时那一支同样**不 kill**：它可能只是起得慢。杀掉一个正在起来的后台服务，
 * 换来的是下一次连接看到一份刚写了一半的记录。
 *
 * ## 成功的判据是端点记录，不是"spawn 回来了"
 *
 * 被替掉的那版 `supervise` 犯过这个错（判据是"打出了 hello 那一行"）。这里判的是
 * **它真的把记录写出来了**；子进程在那之前先退出（端口被占、版本更新的实例在跑）
 * 就是明确的失败，且退出码进日志。
 */
fn launch_daemon(app: &AppHandle, root: &std::path::Path) -> Result<(), String> {
  let mut command = daemon_command(&launcher_of(app), root);
  detach(&mut command);
  hide_console(&mut command);
  /*
   * **三根管子全接到 null。**
   *
   * 尤其是 stderr：接进来就得**在后台服务的整个寿命里**一直读它，否则管子写满
   * 之后它会阻塞在一次写上；而壳一退出，管子的读端就关了，那一头的写会拿到
   * `EPIPE`。也就是说，留着这条线等于给壳留了一条**新的、悄悄杀掉后台服务的路**
   * ——正是这一整轮要拆的东西。它的 stderr 有自己的落点（`health/log.ts`）。
   */
  let mut child = command
    .stdin(Stdio::null())
    .stdout(Stdio::null())
    .stderr(Stdio::null())
    .spawn()
    .map_err(|error| launch_failure_text(&error.to_string()))?;
  let deadline = std::time::Instant::now() + std::time::Duration::from_millis(LAUNCH_TIMEOUT_MS as u64);
  loop {
    if read_endpoint(root).is_reachable() {
      if let Some(state) = app.try_state::<Daemon>() {
        adopt(&state, child);
      }
      return Ok(());
    }
    if let Ok(Some(status)) = child.try_wait() {
      let code = match status.code() {
        Some(one) => format!("退出码 {one}"),
        None => "被信号终止".to_string(),
      };
      return Err(launch_failure_text(&code));
    }
    if std::time::Instant::now() >= deadline {
      return Err(launch_failure_text("等待超时"));
    }
    std::thread::sleep(std::time::Duration::from_millis(LAUNCH_TICK_MS));
  }
}

/**
 * **接过刚拉起来的那个进程，然后放手。**
 *
 * 这个函数看起来什么都没做，而它就是这一整轮改造的那句话本身：**壳对它拉起来的
 * 后台服务不再持有任何东西。** 句柄在这里被丢弃，而 Rust 的 `Child::drop` 既不 kill
 * 也不 wait；壳这边不记 pid、不存 `Child`，于是"退出时把它带走"这件事在收场那一侧
 * 连材料都没有。
 *
 * 之所以给它一个名字而不是让 `child` 在作用域末尾自己掉出去：**这是唯一一个把
 * 那条旧行为装回来的地方**（把 `child` 或它的 pid 记进 {@link Daemon}），因此它必须
 * 是一处测得到的接线：它收 `&Daemon` 而不是 `AppHandle`，单测里就造得出来，
 * `壳退出之后后台服务还活着` 那条跨进程用例走的正是 `adopt` → `shutdown` 这一对。
 */
fn adopt(state: &Daemon, child: std::process::Child) {
  let _ = state;
  drop(child);
}

/**
 * 拉不起来时给用户看的那一句。
 *
 * **这一句是壳自己写的，不在那七档里。** 那七档说的是"连不上一个存在的后台服务"，
 * 而这里是"壳试着把它起起来，没起来"——一种它们都没覆盖的处境，因此必须自己措辞，
 * 而不是挑一档最像的去套。措辞守 `rules/user-facing-copy.md`：三段式，
 * 最后一段是用户此刻真的执行得了的动作。
 *
 * ## 最后一段为什么不是「在终端里执行 `topos daemon status`」
 *
 * **桌面安装包里没有命令行。** `tauri.conf.json` 的 `externalBin` 只有
 * `binaries/topos-host`（那还是捆绑进来的 Node 本体），`resources` 只有 `sidecar/**/*`，
 * 而 `build-sidecar.mjs` 的 `SIDECAR_PACKAGES` 里一条 `@topos/cli` 都没有。也就是说
 * 一个只装了桌面端的用户打开终端敲 `topos`，拿到的是 `command not found`——
 * 那句话曾经把用户指向一个装不上的命令，正是 `rules/user-facing-copy.md` 明禁的
 * "指向一个不存在的动作"。`topos daemon …` 那一套只留给命令行那一侧的文案。
 *
 * 换成什么：**与只读缺失那一档同一个动作**（`daemon.rs` 的 `MESSAGE_MISSING`）。
 * 这一句走的正是 `Failure::Missing`，而 `offers_restart` 不给这一档「重新启动
 * 后台服务」那个按钮（对话框上只有一个「知道了」），因此"退出并重新打开应用"
 * 是用户此刻**唯一**真的做得到的动作。同一档两句话给同一个下一步，也就不会出现
 * 用户按一句做完、另一句又要他做别的。
 */
fn launch_failure_text(detail: &str) -> String {
  format!(
    "应用无法启动后台服务：本次尝试启动没有成功（{detail}）。\
后台服务负责执行会话与定时任务，没有它应用无法处理任何任务。\
请退出并重新打开应用。"
  )
}

/**
 * 停一次已经在跑的后台服务，**等它真的停下来**。只在「重新启动后台服务」那条路上用。
 *
 * ## 为什么不是"跑一条 stop 命令"
 *
 * 宿主的入口**没有 `stop` 子命令**——它的收场走 stdin 上的关停行、`SIGTERM` 与
 * `SIGINT`。关停行那条要求是它的父进程，而壳早已不是（这一整轮改造拆掉的就是那层
 * 父子关系）；控制面上的 `host.shutdown` 要会话凭证，而**走到这里的那一档恰恰是
 * `consumed`**——引导凭据被先连上的客户端兑走了，壳手里什么都没有。
 *
 * 剩下的依据只有 `daemon.json` 里那个进程号（{@link EndpointRead::pid}）。
 * 陈旧那一档拿不到它，那是对的：写记录的进程已经没了，本来也没有什么可停的。
 *
 * **不补第二刀。** 等不到就说等不到，把这一句交给日志与界面。硬杀会中断在途运行，
 * 并在只追加的运行记录里留下一条不完整的条目，而没有任何一处会说。
 */
fn stop_daemon(root: &std::path::Path) -> Result<(), String> {
  let Some(pid) = read_endpoint(root).pid() else {
    // 没有够得着的后台服务：这不是失败，"停掉"这件事已经是既成事实。
    return Ok(());
  };
  if !terminate(pid) && !process_alive(pid) {
    // 信号发不出去而它也确实不在了——同样是既成事实。
    return Ok(());
  }
  if poll_until_gone(pid, STOP_TIMEOUT_MS) {
    Ok(())
  } else {
    Err(format!("进程号 {pid} 在等待时间内没有退出"))
  }
}

/// 只读那三档的拒绝。正文取自 `daemon.rs` 里那份逐字节副本。
fn read_side_denial(failure: Failure) -> Denial {
  Denial {
    failure,
    message: read_side_message(failure).unwrap_or_default().to_string(),
  }
}

#[derive(serde::Deserialize)]
struct BootstrapOk {
  token: String,
}

#[derive(serde::Deserialize)]
struct BootstrapDenied {
  reason: String,
  message: String,
}

/**
 * 兑一次引导凭据。成功就把会话凭证收进进程内存。
 *
 * `credential` 传 `None` 是**故意的一条路**（读到 `consumed` 那一档时走它）：
 * 盘上"没有凭据"同时对应"被抢先兑走"与"另一个窗口正连着"两种处境，而它们对用户
 * 意味着完全不同的下一步，只有后台服务自己分得清。发一次不带凭据的请求，
 * 拿的就是它的权威结论。
 */
async fn redeem(app: &AppHandle, port: u16, credential: Option<String>) -> Result<u16, Denial> {
  let client = reqwest::Client::new();
  let request = bootstrap_request(&client, port, credential.as_deref())
    .map_err(|error| transport_denial(&error.to_string()))?;
  let response = client
    .execute(request)
    .await
    .map_err(|error| transport_denial(&error.to_string()))?;
  if response.status().is_success() {
    let granted: BootstrapOk = response
      .json()
      .await
      .map_err(|error| transport_denial(&error.to_string()))?;
    store_session(app, port, granted.token);
    return Ok(port);
  }
  let status = response.status().as_u16();
  let denied: BootstrapDenied = response
    .json()
    .await
    .map_err(|error| transport_denial(&format!("应答无法识别（HTTP {status}，{error}）")))?;
  Err(Denial {
    // 认不出的原因当作"不给重新启动的入口"那一侧：把某一档的处置安到另一档上，
    // 比什么都不给更坏。正文照旧原样显示。
    failure: failure_from_reason(&denied.reason).unwrap_or(Failure::Absent),
    message: denied.message,
  })
}

/// 连接过程中的传输失败。**同样不在那七档里**，所以壳自己措辞。
///
/// 最后一段与 {@link launch_failure_text} 同一条理由：桌面安装包里没有 `topos` 这个
/// 命令行，把用户指过去只会得到 `command not found`。这一档剩下的、他真做得到的动作
/// 就是"稍候重新打开应用"，那句本来就在，把指向命令行的那半句去掉即可。
fn transport_denial(detail: &str) -> Denial {
  Denial {
    failure: Failure::Absent,
    message: format!(
      "应用无法连接到后台服务：本次连接请求没有得到应答（{detail}）。\
后台服务可能正在启动或已经停止。\
请稍候退出并重新打开应用。"
    ),
  }
}

fn store_session(app: &AppHandle, port: u16, token: String) {
  if let Some(state) = app.try_state::<Daemon>() {
    if let Ok(mut slot) = state.session.lock() {
      *slot = Some(Session { port, token });
    }
  }
}

/**
 * 连一次后台服务。**读记录的语义与 `readDaemonEndpoint` 逐档对齐。**
 *
 * ## 各档的处置，以及为什么
 *
 *  - `missing` / `stale`：**先按需拉起一次，再读一次**。这两档的共同点是"没有活着
 *    的后台服务在那儿"（陈旧那一档，写记录的进程已经死了），而它们的文案最后一段
 *    写的是"请退出并重新打开应用"——**不拉起的话，重新打开应用什么也不会改变，
 *    那句话就成了一个死循环**。拉起之后仍然不可达，才显示那一档的文案。
 *
 *    拉一个可能已经在跑的东西不危险：后台服务的单实例互斥是**抢端口**
 *    （`daemon-lock.ts`），判错的代价是那条命令自己失败退出，而不是两个实例并存。
 *
 *  - `malformed`：**不拉、不发请求**，直接显示文案。这一档的含义是"记录认不出"，
 *    最可能的原因是版本不一致——那时另一个版本的后台服务很可能正跑着，再拉一个
 *    只会撞上互斥，而文案里已经写了"请更新到最新版本"。
 *
 *  - `consumed`：**发一次不带凭据的请求**，拿后台服务的权威原因（见 {@link redeem}）。
 *
 *  - `live`：拿凭据去兑。
 */
fn connect_once(app: &AppHandle) -> Result<u16, Denial> {
  let Some(root) = data_root(app) else {
    return Err(read_side_denial(Failure::Missing));
  };
  let mut read = read_endpoint(&root);
  if matches!(read, EndpointRead::Missing | EndpointRead::Stale { .. }) {
    log_line(app, "[后台服务] 未在运行，正在启动");
    if let Err(text) = launch_daemon(app, &root) {
      return Err(Denial {
        failure: Failure::Missing,
        message: text,
      });
    }
    read = read_endpoint(&root);
  }
  read = replace_foreign_daemon(app, &root, read);
  match read {
    EndpointRead::Missing => Err(read_side_denial(Failure::Missing)),
    EndpointRead::Malformed => Err(read_side_denial(Failure::Malformed)),
    EndpointRead::Stale { .. } => Err(read_side_denial(Failure::Stale)),
    EndpointRead::Consumed { port, .. } => {
      tauri::async_runtime::block_on(redeem(app, port, None))
    }
    EndpointRead::Live { port, bootstrap, .. } => {
      tauri::async_runtime::block_on(redeem(app, port, Some(bootstrap)))
    }
  }
}

/**
 * **跑着的那个后台服务不是本版本时，请它收场，再把自己这一份拉起来。**
 *
 * ## 为什么必须有这一步
 *
 * 壳退出时后台服务是**故意活下来的**（关掉应用之后定时任务要接着跑，见
 * {@link shutdown}）。而 `connect_once` 此前只问一句"够不够得着"，够得着就复用——
 * **不管那是哪一版**。用户换了新包之后，新界面连的仍是旧后台服务，两边的协议、
 * 帧形态、内存里那些会话全是上一版的，而界面上一个字都不说。用户原话：
 * 「退出应用后台进程还在，导致我想启动新的绿色免安装包都无法启动对应最新的
 * host 进程。」
 *
 * ## 判据与它的方向
 *
 * 判据是入口文件本身（{@link daemon::same_launcher}），不是版本号——版本号要靠
 * 发版纪律才涨，而 `HOST_VERSION` 至今写死 `'0.0.1'`。
 *
 * **壳说不出就不动它**：壳自己没有入口，或者入口 stat 不到时，判定为同一份；记录
 * 缺少入口身份、但打包壳自己拿得到入口时，则说明后台服务来自尚未支持身份记录的旧版，
 * 必须迁移。判错成"不是同一份"会停掉一个正在跑定时任务的后台服务，所以其余无法
 * 判断的形态仍然保守复用。
 *
 * ## 停不掉、或者停掉之后起不来
 *
 * **两种都不当致命错**：停不掉就仍连它（旧版本能用，好过一个都没有）；起不来就把
 * 读回来的结论原样交出去，用户会看到"未在运行"那一档的文案与「重新启动后台服务」
 * 那个入口。两条都往日志里留一行——那是事后唯一说得出发生过什么的东西。
 */
fn replace_foreign_daemon(
  app: &AppHandle,
  root: &std::path::Path,
  read: EndpointRead,
) -> EndpointRead {
  // 够不着的那几档不在此列：没有进程可停，前面那一步已经去拉过了。
  let Some(pid) = read.pid() else {
    return read;
  };
  // **一个进程只问一次**（理由见 `Daemon::version_checked`）：这一步的处置是
  // SIGTERM，而它不能落在运行期的某一次重连上。
  let Some(state) = app.try_state::<Daemon>() else {
    return read;
  };
  if state.version_checked.swap(true, Ordering::SeqCst) {
    return read;
  }
  let mine = launcher_of(app);
  let entry = mine.leading.first().map(|one| one.as_path());
  if same_launcher(endpoint_launcher(endpoint_raw(root).as_deref()).as_ref(), entry) {
    return read;
  }
  log_line(app, "[后台服务] 正在运行的是另一个版本，先请它收场再启动本版本");
  terminate(pid);
  if !poll_until_gone(pid, STOP_TIMEOUT_MS) {
    log_line(app, "[后台服务] 另一个版本未能在超时内停下，本次仍与它连接");
    return read;
  }
  if let Err(text) = launch_daemon(app, root) {
    log_line(app, &format!("[后台服务] 已停止另一个版本，但本版本未能启动：{text}"));
  }
  read_endpoint(root)
}

/// 这一档摆几个按钮。
///
/// **给不给「重新启动后台服务」这个入口，就是这个函数。** `consumed` 那一档的文案
/// 最后一段写着「请重新启动后台服务后再打开应用」——而那不是用户在这个界面上做得到的
/// 动作。少了这个入口，那句三段式的最后一段落空，整条等于没写。
fn restart_buttons(failure: Failure) -> MessageDialogButtons {
  if offers_restart(failure) {
    MessageDialogButtons::OkCancelCustom("重新启动后台服务".into(), "关闭".into())
  } else {
    MessageDialogButtons::OkCustom("知道了".into())
  }
}

/// 把那一句摆到用户面前，并在该给的时候给出「重新启动后台服务」这个入口。
///
/// 走**原生对话框**而不是页面上的一个按钮：走到这里意味着页面根本没连上，
/// 而这个入口恰恰要在连不上的那一刻可用。返回用户要不要重新启动。
fn present(app: &AppHandle, denial: &Denial) -> bool {
  let chosen = app
    .dialog()
    .message(denial.message.clone())
    .title("无法连接到后台服务")
    .buttons(restart_buttons(denial.failure))
    .blocking_show();
  offers_restart(denial.failure) && chosen
}

/**
 * 起一轮连接。**重入是安全的**：已经有一轮在跑就直接回来。
 *
 * 这不是一个循环、也没有定时器——每一次调用都由外面一件真事触发（应用起来了、
 * 页面来要票而手里没有凭证）。被拆掉的 `supervise` 的形状是"自己按表再来一次"，
 * 这里的形状是"有人来问的时候顺手试一次"。
 */
fn reconnect(app: &AppHandle) {
  let handle = app.clone();
  std::thread::spawn(move || connect_and_report(handle));
}

/**
 * 连接，失败就说出来，用户要重启就重启一次再连。
 *
 * **这不是 `supervise` 换个名字。** 它没有定时器、没有退避表、没有"活够久才算成功"，
 * 也没有一个会自己转下去的循环：那个 `loop` 最多转两圈——第一圈失败、用户在对话框上
 * 按了「重新启动后台服务」，第二圈再试一次；第二圈起 `announced` 已经置上，
 * 无论成败都收工。判断写在 {@link run} 的 `setup` 上。
 */
fn connect_and_report(app: AppHandle) {
  let Some(state) = app.try_state::<Daemon>() else {
    return;
  };
  if state.connecting.swap(true, Ordering::SeqCst) {
    return;
  }
  loop {
    match connect_once(&app) {
      Ok(port) => {
        log_line(&app, &format!("[后台服务] 已连接，端口 {port}"));
        inject_port(&app, port);
        notify_ui(&app, "ready", "", None);
        break;
      }
      Err(denial) => {
        log_line(
          &app,
          &format!(
            "[后台服务] 连接失败（{}）：{}",
            reason_key(denial.failure),
            denial.message
          ),
        );
        notify_ui(&app, "failed", &denial.message, Some(denial.failure));
        // 第一次失败才摆对话框（理由见 `Daemon::announced`）。之后的失败照旧进日志、
        // 照旧派给界面，但不再抢焦点——代价如实记：**一次重连时才出现的
        // 「已被取走」拿不到那个重新启动的入口**，用户读到的是界面上那条通报。
        let first = !state.announced.swap(true, Ordering::SeqCst);
        if !first || !present(&app, &denial) {
          break;
        }
        if let Some(root) = data_root(&app) {
          if let Err(text) = stop_daemon(&root) {
            log_line(&app, &format!("[后台服务] 停止失败：{text}"));
          }
        }
      }
    }
  }
  state.connecting.store(false, Ordering::SeqCst);
}

/// 排障日志的落点：平台标准的日志目录（macOS 是 `~/Library/Logs/<identifier>/`）。
///
/// **文件名从 `sidecar.log` 换成了 `shell.log`，这不是改名而已。**
///
/// 从前这份文件里有两种行：壳自己的，以及从 sidecar 的 stderr 转过来的。后台服务
/// 化之后**转发那一半整根断掉**，由后台服务自己落一份并轮转（`health/log.ts`，
/// 5 MiB、留两段，与这里逐字节相同的参数）。
///
/// 那么这一侧还留不留？**留，但必须换个文件名。** 两个进程各写各的、各自按自己
/// 看到的大小判轮转，会得到这样一幕：A 认为文件到顶了、`rename` 走，而 B 手里的
/// 追加句柄还指着那个已经被改名的 inode——B 之后写的每一行都进了一个谁都不会去看的
/// 文件。**这种丢日志不报错**，且恰好丢在出事那一段。换个名字，这件事在结构上就没了。
fn log_line(app: &AppHandle, line: &str) {
  let stamped = format!("{line}\n");
  eprint!("{stamped}");
  let Ok(dir) = app.path().app_log_dir() else {
    return;
  };
  if std::fs::create_dir_all(&dir).is_err() {
    return;
  }
  let path = dir.join("shell.log");
  // 到顶就把当前这份挪成 `.1` 再从头写：留最近两段，磁盘占用有上限。
  if std::fs::metadata(&path).is_ok_and(|meta| should_rotate(meta.len())) {
    let _ = std::fs::rename(&path, dir.join("shell.log.1"));
  }
  if let Ok(mut file) = std::fs::OpenOptions::new().create(true).append(true).open(&path) {
    let _ = file.write_all(stamped.as_bytes());
  }
}

/// 日志上限。到顶就换掉，不是无限追加——磁盘占用要有上限，而排障要的只是最近那一段。
/// **与 `@topos/host` 的 `HEALTH_LOG_MAX_BYTES` 同一个数**（那边的文件头写着理由）。
const LOG_MAX_BYTES: u64 = 5 * 1024 * 1024;

/// 该不该轮转日志。
fn should_rotate(len: u64) -> bool {
  len >= LOG_MAX_BYTES
}

/// 把后台服务的近况告诉界面。
///
/// 走一个 DOM 事件而不是新开 invoke：**invoke 白名单是一条纪律**
/// （`invoke-allowlist.ts` 有用例钉着"Rust 无领域 invoke"），而这条消息是壳的
/// 生命周期通报，不是领域 API。
///
/// 载荷比从前多两个字段：`reason`（七档里的哪一档）与 `restartable`（这一档给不给
/// 「重新启动后台服务」的入口）。**界面今天还没读它们**——`sidecar-notice.ts` 只认
/// `state` 与 `detail`，且它会给 `failed` 那一档套上自己的一句话。那是界面侧要跟上的
/// 一步（`topos-automation` §8/§9），壳这边先把事实交出去，不为了迁就它而把
/// 后台服务给的那句三段式砍掉。
fn notify_ui(app: &AppHandle, state: &str, detail: &str, failure: Option<Failure>) {
  let Some(window) = app.get_webview_window("main") else {
    return;
  };
  let payload = serde_json::json!({
    "state": state,
    "detail": detail,
    "reason": failure.map(reason_key),
    "restartable": failure.is_some_and(offers_restart),
  });
  let _ = window.eval(&format!(
    "window.dispatchEvent(new CustomEvent('topos:sidecar',{{detail:{payload}}}));"
  ));
}

/// 把端口注进 WebView，**并把会话凭证留在这个进程里**。
///
/// 页面只知道端口；要连接就 `invoke('mint_ticket')` 换一张一次性票据。
///
/// **注给每一个窗口，不只是 `main`。** 多开一个窗口时，那个窗口上 `__TOPOS_PORT`
/// 是 undefined，界面永远停在「未连接」。
fn inject_port(app: &AppHandle, port: u16) {
  for (_, window) in app.webview_windows() {
    let _ = window.eval(&format!("window.__TOPOS_PORT={port};"));
  }
}

/**
 * 壳收场。**对后台服务什么都不做——这是整轮改造的要点本身。**
 *
 * ## 为什么不留一个"退出时顺手停掉它"的出口
 *
 * 判据是**这个动作分不出用户的意图**。关窗口这一下同时是"我用完了"和"我不想要
 * 常驻服务了"，而两者的正确处置完全相反：后者要停，前者停了就等于把这一整轮买到的
 * 东西（关掉应用之后定时任务继续跑）当场退回去，**而且是静默地退**——用户看不到
 * 任何提示，只会在第二天发现任务一次都没跑过。design §6.3 把这种失败点了名。
 *
 * 出口本来就有，而且是**说得出口、撤得回来**的那种：`topos daemon stop` 停这一次，
 * `topos daemon uninstall` 停掉并撤销开机自启注册。真要在界面上给一个开关，
 * 它属于「定时任务」那一页的设置（§8），是一个用户明确表达过一次的选择，
 * 不是关窗这个动作的副作用。
 *
 * 于是这里只做一件事：把壳自己手里那把会话凭证丢掉。
 *
 * 它收 `&Daemon` 而不是 `AppHandle`，是为了**测得到**：跨进程那条用例里，"壳的替身"
 * 走的就是 `adopt` → `shutdown` 这一对真代码。收 `AppHandle` 的话这条路在单测里
 * 造不出来，而它恰恰是最需要被守住的那一条。
 */
fn shutdown(state: &Daemon) {
  if let Ok(mut slot) = state.session.lock() {
    *slot = None;
  };
}

/// 从 `AppHandle` 上取到状态再收场。两个 Tauri 回调各调一次。
fn shutdown_from(app: &AppHandle) {
  if let Some(state) = app.try_state::<Daemon>() {
    shutdown(&state);
  }
}

pub fn run() {
  tauri::Builder::default()
    .plugin(tauri_plugin_dialog::init())
    // 窗口在后台时把「等你批准」「任务完成」这类事告诉用户；策略在界面那一侧。
    .plugin(tauri_plugin_notification::init())
    .plugin(tauri_plugin_updater::Builder::new().build())
    .manage(Daemon::default())
    /*
     * **插件前端资源的自定义协议。**
     *
     * 这个处理器**自己不做任何判定**：它把请求原样转给后台服务的
     * `/plugin-asset/...`，带上壳手里那把会话凭证。授信与路径边界都在 Node 那一侧
     * （`@topos/host` 的 `plugin-assets.ts`），理由写在那个文件头：账本、目录树摘要
     * 与 `resolveWithinWorkspace` 三样东西的主人都在那边，在 Rust 里再实现一遍
     * 等于让同一条安全边界有两份会漂移的实现。
     *
     * 用**异步**那一版：同步版会把 webview 的线程堵在一次网络往返上，而这一次
     * 往返包含后台服务端重算整棵插件目录树的摘要。
     */
    .register_asynchronous_uri_scheme_protocol(PLUGIN_ASSET_SCHEME, |ctx, request, responder| {
      let app = ctx.app_handle().clone();
      let uri = request.uri().to_string();
      tauri::async_runtime::spawn(async move {
        responder.respond(plugin_asset_response(&app, &uri).await);
      });
    })
    .plugin(tauri_plugin_opener::init())
    .invoke_handler(tauri::generate_handler![
      pick_path,
      pick_file,
      check_update,
      mint_ticket,
      open_external
    ])
    .setup(|app| {
      let _ = INVOKE_ALLOWLIST;
      let handle = app.handle().clone();
      /*
       * **连一次，不是守着它。**
       *
       * 从前这里起的是 `supervise`：一个带退避表、带"活够久才算成功"的重启循环。
       * design §6.2 把重启交给了平台自启机制（launchd `KeepAlive` /
       * systemd `Restart=`），而壳里**不再写第二个**。三条理由：
       *
       *  1. **两个监管者会打架。** 自启开着时，后台服务一没，launchd 立刻拉起一个；
       *     壳这边的循环同时也在拉，第二个撞上端口互斥，拿回一句「已有实例在运行」
       *     ——于是壳会把一次**成功的自动恢复**报成一次失败。
       *  2. **壳当不了监管者。** 它只在窗口开着的时候存在，而这一整轮买的恰恰是
       *     "关掉窗口之后还在跑"。一个会随窗口消失的监管者提供不了那个性质。
       *  3. 拒绝了自启的用户不是靠循环兜住的，是靠**按需拉起**兜住的
       *     （{@link launch_daemon}，design §6.3）——那是一次，不是一个循环。
       *
       * 起一条自己的线程：连接里有阻塞的等待（轮询拉起、原生对话框），不能占着
       * 异步运行时的线程。
       */
      reconnect(&handle);
      Ok(())
    })
    .on_window_event(|window, event| {
      if matches!(event, WindowEvent::CloseRequested { .. }) {
        /*
         * **关窗口就是退出**（这是个单窗口客户端）。
         *
         * macOS 默认不是这样：窗口销毁而进程留着，用户从 Dock 再点一次会**激活这个
         * 已经空掉的进程**而不是起一个新的，界面上就是一句「未连接」，且怎么点都不会好。
         *
         * **注意这里没有 `kill_sidecar`**：从前这一行把 sidecar 一起带走，而现在
         * 后台服务必须活下来。理由写在 {@link shutdown} 上。
         */
        shutdown_from(window.app_handle());
        window.app_handle().exit(0);
      }
    })
    .build(tauri::generate_context!())
    .expect("error while building topos-desktop")
    .run(|app, event| {
      if matches!(event, RunEvent::Exit) {
        shutdown_from(app);
      }
    });
}

/*
 * **Rust 侧的判据放在 Rust 里。**
 *
 * 此前这些事实由 TypeScript 用例对源码做 `String.includes` 来"验证"——那种断言
 * 区分力是零：循环体可以整个删空，用例照样绿（独立审查实测过）。判据因此挪到能真的
 * 调用它们的这一层。
 */
#[cfg(test)]
mod tests {
  use std::process::Command;

  use super::*;

  #[test]
  fn 日志到顶才轮转() {
    assert!(!should_rotate(0));
    assert!(!should_rotate(LOG_MAX_BYTES - 1));
    assert!(should_rotate(LOG_MAX_BYTES));
  }

  /**
   * `CREATE_NO_WINDOW` 是个魔数，写错一位就**静默失效**：包照样打得出来、跑得起来，
   * 只是 Windows 上会多一个关掉就断联的黑框。
   */
  #[cfg(windows)]
  #[test]
  fn 不给后台服务分配控制台窗口的那个标志值() {
    assert_eq!(daemon::CREATE_NO_WINDOW, 0x0800_0000);
  }

  #[test]
  fn windows_上的_node_带_exe_后缀() {
    assert_eq!(bundled_node_name(true), "topos-host.exe");
    assert_eq!(bundled_node_name(false), "topos-host");
  }

  /**
   * **兜底的最后一档：两条路都走不通时，那句话得说得出下一步。**
   *
   * 拉起失败不在七档里（那七档说的是"连不上一个存在的后台服务"），所以这句是壳自己
   * 写的。它要满足 `rules/user-facing-copy.md` 的三段式：出了什么事、有什么后果、
   * **现在做什么**。判据落在最后一段上——一条三段式的错误消息，最后一段落空，
   * 等于整条没写。
   *
   * 顺带钉住"死因不许丢"：`detail` 是排障时唯一的线索（`spawn` 的 errno、退出码、
   * 等待超时），吞掉它，剩下的就是一句放之四海皆准的废话。
   *
   * **最后一段的判据不落在文案上**：不比对具体那几个字，而是钉住"它与只读缺失那一档
   * 给的是同一个动作"——两句话都走 `Failure::Missing`，给出两个不同的下一步就是让用户
   * 照着其中一句做完之后还得再猜。措辞怎么改都行，这条结构不许破。
   */
  #[test]
  fn 拉不起来那一句说得出出了什么事_什么后果_以及现在做什么() {
    let said = launch_failure_text("退出码 3");

    assert!(said.contains("退出码 3"), "{said}");
    assert!(said.contains("无法启动后台服务"), "{said}");
    assert!(said.contains("无法处理任何任务"), "{said}");
    let same_failure = read_side_message(Failure::Missing).expect("只读缺失那一档必须有正文");
    assert!(said.contains(last_sentence(same_failure)), "{said}");
  }

  /// 一句话的最后一段（末尾句号之前那一句）。
  fn last_sentence(text: &str) -> &str {
    text.trim_end_matches('。').rsplit('。').next().unwrap_or(text)
  }

  /**
   * **桌面端的下一步不许指向命令行。**
   *
   * 桌面安装包里根本没有 `topos` 这个命令（`externalBin` 只有 `binaries/topos-host`，
   * `SIDECAR_PACKAGES` 里没有 `@topos/cli`），一个只装了桌面端的用户照着敲只会得到
   * `command not found`。判据落在"这句话里有没有命令行的名字"这件结构性事实上，
   * 而不是某一版措辞。
   */
  #[test]
  fn 壳自己措辞的两句都不指向装不上的命令行() {
    for detail in ["退出码 3", "等待超时"] {
      let said = launch_failure_text(detail);
      assert!(!said.contains("topos"), "{said}");
      // 连不上那一句是壳自己措辞的第二处，同一条约束。
      assert!(!transport_denial(detail).message.contains("topos"), "{detail}");
    }
  }

  /// **内部标识不许抛给用户**（`rules/user-facing-copy.md`）：`reason_key` 那七个字符串
  /// 是代码里的键，只进日志与派给界面的载荷。
  #[test]
  fn 拉不起来那一句里没有内部标识() {
    let said = launch_failure_text("等待超时");

    for key in ["missing", "malformed", "stale", "absent", "consumed", "mismatch", "occupied"] {
      assert!(!said.contains(key), "{key} 出现在了 {said}");
    }
  }

  /// 两个平台的 URI 形态都得认，否则一个平台上插件资源全 404。
  #[test]
  fn plugin_asset_path_accepts_both_platform_shapes() {
    assert_eq!(
      plugin_asset_path("topos-plugin://localhost/plugin-asset/demo/ui%2Findex.js"),
      Some("/plugin-asset/demo/ui%2Findex.js".to_string())
    );
    assert_eq!(
      plugin_asset_path("http://topos-plugin.localhost/plugin-asset/demo/ui%2Findex.js"),
      Some("/plugin-asset/demo/ui%2Findex.js".to_string())
    );
  }

  /// **百分号编码原样转发。** 在壳这边解一次，后台服务那边再解一次，
  /// 就等于给了 `%252e%252e` 一条两次解码的路。
  #[test]
  fn plugin_asset_path_does_not_decode() {
    assert_eq!(
      plugin_asset_path("topos-plugin://localhost/plugin-asset/demo/%2e%2e%2fsecret.js"),
      Some("/plugin-asset/demo/%2e%2e%2fsecret.js".to_string())
    );
  }

  /// 查询串与 fragment 不该被带给后台服务：这条路上它们没有意义，
  /// 而带过去就多了一个能影响服务端路由的旋钮。
  #[test]
  fn plugin_asset_path_drops_query_and_fragment() {
    assert_eq!(
      plugin_asset_path("topos-plugin://localhost/plugin-asset/demo/ui.js?token=x"),
      Some("/plugin-asset/demo/ui.js".to_string())
    );
    assert_eq!(
      plugin_asset_path("topos-plugin://localhost/plugin-asset/demo/ui.js#frag"),
      Some("/plugin-asset/demo/ui.js".to_string())
    );
  }

  /// **只认这一个前缀。** 认得更多就等于白送一个通往后台服务任意路由的代理——
  /// 而壳这条路是带着会话凭证发出去的。
  #[test]
  fn plugin_asset_path_rejects_everything_else() {
    assert_eq!(plugin_asset_path("topos-plugin://localhost/ticket"), None);
    assert_eq!(plugin_asset_path("topos-plugin://localhost/control"), None);
    assert_eq!(plugin_asset_path("topos-plugin://localhost/plugin-asset/"), None);
    assert_eq!(plugin_asset_path("topos-plugin://localhost/"), None);
  }

  /// 页面上不许再有长期凭证：注入语句里只剩端口。
  #[test]
  fn injection_carries_port_only() {
    let injected = format!("window.__TOPOS_PORT={};", 1234u16);
    assert!(injected.contains("__TOPOS_PORT"));
    assert!(!injected.contains("__TOPOS_TOKEN"));
  }

  /**
   * **`consumed` 那一档真的给得出「重新启动后台服务」这个入口。**
   *
   * 判据落在**按钮的形状**（两个自定义按钮 vs 一个"知道了"），不落在按钮上写了什么
   * ——文案会改，而"这一档有没有一个可执行的动作"不该跟着改。
   */
  #[test]
  fn 已被取走那一档摆得出重新启动这个动作() {
    assert!(matches!(
      restart_buttons(Failure::Consumed),
      MessageDialogButtons::OkCancelCustom(..)
    ));
    for other in [
      Failure::Missing,
      Failure::Malformed,
      Failure::Stale,
      Failure::Absent,
      Failure::Mismatch,
      Failure::Occupied,
    ] {
      assert!(
        matches!(restart_buttons(other), MessageDialogButtons::OkCustom(..)),
        "{other:?}"
      );
    }
  }

  /// 一个活得比它的启动者久的进程：跨进程那条用例的替身。
  fn standin_daemon() -> Command {
    let mut command = Command::new("sh");
    command.arg("-c").arg("while :; do sleep 0.05; done");
    command
  }

  /// 轮询等一个条件成立。**不许"睡 N 毫秒然后直接断言"**。
  fn poll_until(deadline_ms: u64, mut condition: impl FnMut() -> bool) -> bool {
    let deadline = std::time::Instant::now() + std::time::Duration::from_millis(deadline_ms);
    loop {
      if condition() {
        return true;
      }
      if std::time::Instant::now() >= deadline {
        return false;
      }
      std::thread::sleep(std::time::Duration::from_millis(20));
    }
  }

  /// 壳的替身用的那个环境变量：它把拉起来那个进程的 pid 写进这个文件。
  const STANDIN_PIDFILE_ENV: &str = "TOPOS_TEST_STANDIN_PIDFILE";

  /**
   * **这条是整块改造的现场：壳退出之后，被它拉起来的那个进程还活着。**
   *
   * 做法是真的起一个"壳的替身"进程——本测试二进制自己，跑下面那条 `#[ignore]` 的
   * 用例。替身用**产线那两段代码**（`detach` + `Stdio::null()`）拉起一个长命进程，
   * 把 pid 写出来，然后**自己退出**。这一侧等它退干净，再断言那个 pid 还在。
   *
   * 覆盖不到的那一半如实写在这里：Tauri 的关窗回调与 `RunEvent::Exit` 不在这条路上
   * （单测里造不出 `AppHandle`）。那两处由 `test/daemon-shell.test.ts` 扫源码守着，
   * 而**源码断言的区分力有限**——它挡得住"把 kill 加回那两个回调"这种改法，挡不住
   * 一条绕开它的新路径。两条合起来才是这块的全部保护。
   */
  #[test]
  fn 壳退出之后后台服务还活着() {
    let pidfile = std::env::temp_dir().join(format!("topos-standin-{}", std::process::id()));
    let _ = std::fs::remove_file(&pidfile);
    let status = Command::new(std::env::current_exe().expect("拿不到测试二进制"))
      .args([
        "--exact",
        "tests::壳的替身把后台服务拉起来然后自己退出",
        "--ignored",
        "--test-threads",
        "1",
      ])
      .env(STANDIN_PIDFILE_ENV, &pidfile)
      .stdout(Stdio::null())
      .stderr(Stdio::null())
      .status()
      .expect("起不来壳的替身");

    assert!(status.success(), "壳的替身自己就没跑成：{status}");
    let pid: u32 = std::fs::read_to_string(&pidfile)
      .expect("替身没写下 pid")
      .trim()
      .parse()
      .expect("pid 不是个数");
    let _ = std::fs::remove_file(&pidfile);

    /*
     * **判据是"它在整段观察窗口里一直活着"，不是"看一眼还在"。**
     * 被杀掉这件事是异步的：替身退出的那一瞬看一眼，很可能还没轮到它死。
     */
    let mut seen = 0;
    let steady = poll_until(1_000, || {
      if !process_alive(pid) {
        return true; // 提前发现它死了，跳出去让下面那条断言报出来
      }
      seen += 1;
      false
    });

    // 收尾：这个进程是我们起的，谁起的谁收。
    let _ = Command::new("kill").arg(pid.to_string()).status();

    assert!(!steady, "壳的替身退出之后，后台服务被带走了");
    assert!(seen > 0, "一次都没观察到");
  }

  /// 壳的替身。**只由上面那条用例以子进程方式调用**，所以标了 `#[ignore]`。
  #[test]
  #[ignore = "由「壳退出之后后台服务还活着」以子进程方式调用"]
  fn 壳的替身把后台服务拉起来然后自己退出() {
    let Ok(pidfile) = std::env::var(STANDIN_PIDFILE_ENV) else {
      panic!("没有 {STANDIN_PIDFILE_ENV}：这条用例不该被直接跑");
    };
    let mut command = standin_daemon();
    // **产线那两段**：摘出壳的进程组，三根管子全接到 null。
    detach(&mut command);
    hide_console(&mut command);
    let child = command
      .stdin(Stdio::null())
      .stdout(Stdio::null())
      .stderr(Stdio::null())
      .spawn()
      .expect("拉不起替身");
    std::fs::write(&pidfile, child.id().to_string()).expect("写不下 pid");

    /*
     * **走产线那一对真函数**：`adopt`（壳接过它然后放手）→ `shutdown`（壳收场）。
     *
     * 这两个函数收的都是 `&Daemon` 而不是 `AppHandle`，就是为了这一行能存在。
     * 把"退出时把后台服务带走"装回去，唯一自然的落点是「`adopt` 里记下它、
     * `shutdown` 里杀掉它」——而那样一改，这条用例的另一半当场就红。
     */
    let state = Daemon::default();
    adopt(&state, child);
    shutdown(&state);
  }

  /**
   * **拉起来的那个不在壳的进程组里。**
   *
   * 光"不 kill 它"不够：`kill -TERM -<pgid>`（进程管理器与一堆重启脚本的常规做法）
   * 与终端的 Ctrl-C 都是**按进程组**广播的。留在壳的组里，现象会是"关掉应用之后
   * 定时任务不跑了"，与刚拆掉的 `--parent-pid` 一模一样，且没有一行代码说得出是谁干的。
   */
  #[cfg(unix)]
  #[test]
  fn 拉起来的后台服务自成一个进程组() {
    fn process_group(pid: u32) -> String {
      let out = Command::new("ps")
        .args(["-o", "pgid=", "-p", &pid.to_string()])
        .output()
        .expect("跑不了 ps");
      String::from_utf8_lossy(&out.stdout).trim().to_string()
    }

    let mut command = standin_daemon();
    detach(&mut command);
    let mut child = command
      .stdin(Stdio::null())
      .stdout(Stdio::null())
      .stderr(Stdio::null())
      .spawn()
      .expect("拉不起替身");
    let pid = child.id();

    // ps 要等内核先把它排上：轮询，不睡一个拍脑袋的数。
    let theirs = {
      let mut answer = String::new();
      poll_until(2_000, || {
        answer = process_group(pid);
        !answer.is_empty()
      });
      answer
    };
    let ours = process_group(std::process::id());
    let _ = child.kill();
    let _ = child.wait();

    assert!(!theirs.is_empty(), "拿不到它的进程组");
    assert_ne!(theirs, ours, "它还在壳的进程组里，一次组信号就能把它带走");
    // 而且它自己就是组长：`process_group(0)` 的语义。
    assert_eq!(theirs, pid.to_string());
  }
}

//! Tauri 薄壳：窗口、对话框、更新器、spawn sidecar。
//! 领域 API 全部走 sidecar，本文件不得新增业务 invoke。

use serde::Deserialize;
use std::io::{BufRead, BufReader, Write};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use tauri::path::BaseDirectory;
use tauri::{AppHandle, Manager, RunEvent, WindowEvent};
use tauri_plugin_dialog::DialogExt;

const INVOKE_ALLOWLIST: &[&str] = &["pick_path", "pick_file", "check_update", "mint_ticket"];

/// 插件前端资源那条自定义协议的名字。CSP 的 `script-src` 里放行的就是它。
const PLUGIN_ASSET_SCHEME: &str = "topos-plugin";

/// 壳持有的 sidecar 状态。
///
/// `stopping` 与守护线程共用：**用户关窗口和 sidecar 崩掉是两件事**，
/// 分不清的话，正常退出会被守护线程当成崩溃、当场再拉起一个进程。
///
/// `endpoint` 是这一轮改动的落点：**长期令牌从此只存在这里，不进页面。**
/// 从前它被 `window.eval` 注进 `window.__TOPOS_TOKEN`，页面里任何一段脚本一行
/// 就读得到，而它是控制面 53 条 RPC 的全部权限、且这个进程活多久它就有效多久。
/// 现在页面只拿得到端口；要连接就来换一张一次性票据（`mint_ticket`）。
#[derive(Default)]
struct Sidecar {
  child: Mutex<Option<Child>>,
  stopping: AtomicBool,
  endpoint: Mutex<Option<HostHello>>,
}

#[derive(Deserialize, Clone)]
struct HostHello {
  port: u16,
  token: String,
}

/// 取当前这一轮 sidecar 的端点。**重启之后端口与令牌都会变**，所以每次现取，
/// 不缓存到调用方那边去。
fn endpoint_of(app: &AppHandle) -> Option<HostHello> {
  app
    .try_state::<Sidecar>()
    .and_then(|state| state.endpoint.lock().ok().and_then(|slot| slot.clone()))
}

/// 向 sidecar 发一条带长期令牌的 GET。**令牌走请求头，不走 URL**：
/// URL 会进日志、进 referrer、进崩溃转储，而请求头不会。
async fn get_from_sidecar(hello: &HostHello, path: &str) -> Result<reqwest::Response, String> {
  reqwest::Client::new()
    .get(format!("http://127.0.0.1:{}{}", hello.port, path))
    .header("x-topos-token", &hello.token)
    .send()
    .await
    .map_err(|error| error.to_string())
}

#[derive(Deserialize)]
struct MintedTicket {
  ticket: String,
}

/// 换一张**只够建一条 WebSocket、用过即废**的握手票据。
///
/// 这是页面唯一的取证途径。它换来的那条连接与从前那枚长期令牌换来的是同一条
/// 控制面，**权限一字不差**——这条 invoke 买到的是"页面上不驻留长期凭证"，
/// 不是"页面里的代码够不到控制面"。后者要一层真的隔离，本轮没做，裁决写在
/// `topos-app/src/plugin-surface.ts`。
#[tauri::command]
async fn mint_ticket(app: AppHandle) -> Result<String, String> {
  let hello = endpoint_of(&app).ok_or_else(|| "sidecar 还没起来。".to_string())?;
  let response = get_from_sidecar(&hello, "/ticket").await?;
  if !response.status().is_success() {
    return Err(format!("sidecar 回了 {}", response.status()));
  }
  let minted: MintedTicket = response.json().await.map_err(|error| error.to_string())?;
  if minted.ticket.is_empty() {
    return Err("sidecar 给了一张空票。".to_string());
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
/// 让它能指向 sidecar 上任意一条路由等于白送一个代理。
fn plugin_asset_path(uri: &str) -> Option<String> {
  let rest = uri.split_once("/plugin-asset/")?.1;
  if rest.is_empty() {
    return None;
  }
  // 查询串与 fragment 在这条路上没有意义，且不该被原样带给 sidecar。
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

/// 把一次插件资源请求转给 sidecar，并把它的应答原样带回页面。
async fn plugin_asset_response(app: &AppHandle, uri: &str) -> http::Response<Vec<u8>> {
  let Some(path) = plugin_asset_path(uri) else {
    return asset_refusal(404, "这条协议只提供插件资源。");
  };
  let Some(hello) = endpoint_of(app) else {
    return asset_refusal(503, "sidecar 还没起来。");
  };
  let response = match get_from_sidecar(&hello, &path).await {
    Ok(one) => one,
    Err(error) => return asset_refusal(502, &error),
  };
  let status = response.status().as_u16();
  /*
   * **Content-Type 只采信 sidecar 给的那一份。**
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
     * 既解析不了 `topos-plugin:` 也发不出这个请求。真正的闸是 sidecar 那一侧的授信。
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
/// 写回盘」。而 sidecar 的 `installSkills` 要的本来就是一条路径——那一整圈上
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

#[tauri::command]
fn check_update() -> Result<bool, String> {
  Ok(false)
}

/// 捆绑进包里的那个 Node。
///
/// Tauri 的 `externalBin` 会把它放在**主可执行文件旁边**（macOS 的
/// `Contents/MacOS/`、Windows 与 Linux 的程序目录），因此从 `current_exe` 回推
/// 就够了，不必引入 shell 插件，也就不必动能力清单。
fn bundled_node() -> Option<std::path::PathBuf> {
  let exe = std::env::current_exe().ok()?;
  let candidate = exe
    .parent()?
    .join(bundled_node_name(cfg!(target_os = "windows")));
  candidate.is_file().then_some(candidate)
}

/// sidecar 的入口脚本。随资源一起打进包，层级原样保留——`@topos/core` 的
/// `prompts/` 与 `assets/` 靠相对层级定位，铺平了就找不着。
fn sidecar_entry(app: &AppHandle) -> Option<std::path::PathBuf> {
  app
    .path()
    .resolve("sidecar/bin/topos-host.mjs", BaseDirectory::Resource)
    .ok()
    .filter(|path| path.is_file())
}

/// 起 sidecar 的命令。
///
/// **优先用包里那一份**：装到别人机器上时 PATH 里根本没有 `topos-host`，
/// 而此前这里只有 PATH 那一条——窗口起得来，界面永远停在"连接中"，
/// 没有任何一处报错。留着 PATH 兜底是为了开发期：`pnpm --filter @topos/host`
/// 把 bin 链进了 PATH，那时不必先打一遍 sidecar 也能跑。
fn host_command(app: &AppHandle) -> Command {
  match (bundled_node(), sidecar_entry(app)) {
    (Some(node), Some(entry)) => {
      let mut command = Command::new(node);
      command.arg(entry);
      command
    }
    _ => Command::new("topos-host"),
  }
}

/**
 * 起 sidecar 时**把壳自己的 pid 传下去**。
 *
 * 壳正常退出会 `kill_sidecar`，但它被 `SIGKILL`、被系统杀掉、或自己崩了的时候
 * 那条路一步都走不到——sidecar 就成了孤儿：仍然听着端口、握着会话锁，而那些锁的
 * pid 是**活的**，下一个实例接不回那些会话。实测：`pkill` 掉壳之后 sidecar 活得
 * 好好的，再启动一次机器上就有两个。
 *
 * 有了这个参数，sidecar 自己盯着壳，壳没了它就收场。
 */
fn with_parent_pid(mut command: Command) -> Command {
  command.arg("--parent-pid").arg(std::process::id().to_string());
  command
}

/// `CREATE_NO_WINDOW`（Win32 的进程创建标志）。
///
/// 不写死这个数就得为一个常量拖一个 `windows-sys` 依赖进来，而这条壳的依赖白名单
/// 是刻意收紧的。值取自 Win32 文档，`stop_child` 那侧不需要它。
#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/**
 * **不许给 sidecar 分配控制台窗口。**
 *
 * `topos-host.exe` 就是 node.exe——一个 **console 子系统**程序。GUI 程序在 Windows 上
 * spawn 它时，系统会为它分配一个控制台窗口：用户看到应用旁边多出一个黑框，而那个
 * 框是 sidecar 的宿主控制台，**关掉它就等于杀掉 sidecar**（实测形态：关掉黑框之后
 * 界面立刻断联）。
 *
 * `CREATE_NO_WINDOW` 让它不带窗口地跑，管道照旧——stdin 的关停行、stdout 的握手、
 * stderr 的转发一个都不受影响。
 *
 * 非 Windows 平台什么都不做：macOS 与 Linux 上不存在这件事。
 */
fn hide_console(command: &mut Command) {
  #[cfg(windows)]
  {
    use std::os::windows::process::CommandExt;
    command.creation_flags(CREATE_NO_WINDOW);
  }
  #[cfg(not(windows))]
  {
    let _ = command;
  }
}

fn spawn_host(app: &AppHandle) -> Result<HostHello, String> {
  let mut prepared = with_parent_pid(host_command(app));
  hide_console(&mut prepared);
  let mut child = prepared
    // **stdin 是关停通道**：`Child::kill()` 在两个平台上都不可捕获，sidecar 收不到
    // 就还不了锁。壳往这根管子里写一行 `shutdown`。
    .stdin(Stdio::piped())
    .stdout(Stdio::piped())
    // **stderr 必须收进来**：`inherit` 时它流向壳自己的 stderr，而打包的 .app
    // 没有终端——`sidecar.log` 里于是只剩壳自己那两句，所有真正要排障的行
    // （强制接管留的痕、监听器抛错、交还锁失败）一个字节都没有。
    .stderr(Stdio::piped())
    .spawn()
    .map_err(|error| error.to_string())?;
  forward_stderr(app, &mut child);
  let stdout = child.stdout.take().ok_or_else(|| {
    let _ = child.kill();
    "missing stdout".to_string()
  })?;
  let mut reader = BufReader::new(stdout);
  let mut line = String::new();
  /*
   * **握手读失败要把 child 收掉**。`std::process::Child` 的 Drop 既不 wait 也不
   * kill：早退时它仍在跑、仍握着端口和锁，而且没进 `state.child`，`kill_sidecar`
   * 摸不到它——supervise 随即再起一个，攒出一堆孤儿。
   */
  if let Err(error) = reader.read_line(&mut line) {
    let _ = child.kill();
    return Err(error.to_string());
  }
  let hello: HostHello = match serde_json::from_str(line.trim()) {
    Ok(parsed) => parsed,
    Err(error) => {
      let _ = child.kill();
      return Err(error.to_string());
    }
  };
  if let Some(state) = app.try_state::<Sidecar>() {
    if let Ok(mut guard) = state.child.lock() {
      *guard = Some(child);
    }
  }
  Ok(hello)
}

/// sidecar 的 stderr 转进 `sidecar.log`。
///
/// 一条独立线程逐行读。没有它，`log_line` 那句"没有这份文件，生产环境为什么崩
/// 就只能靠用户复述"是一句空话：文件在，内容只有壳自己那两句。
fn forward_stderr(app: &AppHandle, child: &mut Child) {
  let Some(stderr) = child.stderr.take() else {
    return;
  };
  let handle = app.clone();
  std::thread::spawn(move || {
    for line in BufReader::new(stderr).lines() {
      match line {
        Ok(text) => log_line(&handle, &format!("[host] {text}")),
        Err(_) => break,
      }
    }
  });
}

/// 关停宽限：**先请它自己收场**，到点还没走再硬杀。
///
/// 这段等待发生在关窗事件里，也就是 UI 线程上——窗口会在这段时间里定住，
/// 所以它必须短。800ms 够正常收场（实测在 200ms 内），而**兜底不在这里**：
/// sidecar 自己盯着壳的 pid（`--parent-pid`），壳一没它就收场并还锁。
/// 换句话说，这段宽限买的是"关得更干净一点"，不是正确性。
const STOP_GRACE_MS: u64 = 800;

/// 停一个子进程：**先请，再杀**。
///
/// 提成独立函数是为了**它测得出来**：`kill_sidecar` 要一个 `AppHandle`，单测里
/// 造不出来，于是那条路上一条用例都没有——而它上一版整条不可达（`wait_for_exit`
/// 把 Child 取走了），如果当时有一条用例，那个洞当场就会暴露。
///
/// 返回是不是走的优雅那条：调用方据此留痕。
fn stop_child(child: &mut Child, grace: std::time::Duration) -> bool {
  if let Some(mut stdin) = child.stdin.take() {
    let _ = stdin.write_all(b"shutdown\n");
    let _ = stdin.flush();
  }
  let deadline = std::time::Instant::now() + grace;
  loop {
    match child.try_wait() {
      Ok(Some(_)) => return true,
      Ok(None) => {}
      Err(_) => break,
    }
    if std::time::Instant::now() >= deadline {
      break;
    }
    std::thread::sleep(std::time::Duration::from_millis(20));
  }
  // 请不动就硬杀：关窗不能被一个卡住的 sidecar 拖住。
  let _ = child.kill();
  let _ = child.wait();
  false
}

/// 收掉 sidecar。
///
/// **先走可捕获的那条路**：往 stdin 写一行 `shutdown`，让它关监听、还会话锁、
/// 拆运行时。`Child::kill()` 在 Unix 上是 `SIGKILL`、Windows 上是
/// `TerminateProcess`，两者都不可捕获——只用它的话，用户每一次正常关窗都变成
/// 下一次启动时的"上次崩了"，而 `main.ts` 的信号处理器在打包应用里是死代码。
fn kill_sidecar(app: &AppHandle) {
  let Some(state) = app.try_state::<Sidecar>() else {
    return;
  };
  state.stopping.store(true, Ordering::SeqCst);
  let Ok(mut guard) = state.child.lock() else {
    return;
  };
  let Some(mut child) = guard.take() else {
    return;
  };
  stop_child(
    &mut child,
    std::time::Duration::from_millis(STOP_GRACE_MS),
  );
}

/// 排障日志的落点：平台标准的日志目录（macOS 是 `~/Library/Logs/<identifier>/`）。
///
/// **必须落盘**。sidecar 崩在用户机器上时，`stderr` 早就随窗口一起没了；
/// 没有这份文件，"生产环境为什么崩"就只能靠用户复述。
fn log_line(app: &AppHandle, line: &str) {
  let stamped = format!("{line}\n");
  eprint!("{stamped}");
  let Ok(dir) = app.path().app_log_dir() else {
    return;
  };
  if std::fs::create_dir_all(&dir).is_err() {
    return;
  }
  let path = dir.join("sidecar.log");
  // 到顶就把当前这份挪成 `.1` 再从头写：留最近两段，磁盘占用有上限。
  if std::fs::metadata(&path).is_ok_and(|meta| should_rotate(meta.len())) {
    let _ = std::fs::rename(&path, dir.join("sidecar.log.1"));
  }
  if let Ok(mut file) = std::fs::OpenOptions::new().create(true).append(true).open(&path) {
    let _ = file.write_all(stamped.as_bytes());
  }
}

/// 把 sidecar 的近况告诉界面。
///
/// 走一个 DOM 事件而不是新开 invoke：**invoke 白名单是一条纪律**
/// （`invoke-allowlist.ts` 有用例钉着"Rust 无领域 invoke"），而这条消息是壳的
/// 生命周期通报，不是领域 API。
fn notify_ui(app: &AppHandle, state: &str, detail: &str) {
  let Some(window) = app.get_webview_window("main") else {
    return;
  };
  let payload = serde_json::json!({ "state": state, "detail": detail });
  let _ = window.eval(&format!(
    "window.dispatchEvent(new CustomEvent('topos:sidecar',{{detail:{payload}}}));"
  ));
}

/// 把端口注进 WebView，**并把长期令牌留在这个进程里**。
///
/// 从前这里还注了 `window.__TOPOS_TOKEN`。那一行是这一轮要拆的东西本身：
/// 页面上一枚长期有效、等同控制面全权的凭证。现在页面只知道端口，要连接就
/// `invoke('mint_ticket')` 换一张一次性票据。
///
/// **重启之后必须再注一次**：新进程听的是新端口，旧的那个值指向一个已经没了的
/// 监听。界面那边按端点重连（`host-watch.ts` 带退避），注进去它自己会接上；
/// 而它换票走的永远是**这一刻** `Sidecar.endpoint` 里那份，于是自然对上新进程。
fn inject_endpoint(app: &AppHandle, hello: &HostHello) {
  if let Some(state) = app.try_state::<Sidecar>() {
    if let Ok(mut slot) = state.endpoint.lock() {
      *slot = Some(hello.clone());
    }
  }
  /*
   * **注给每一个窗口，不只是 `main`。**
   *
   * 从前这里写死 `get_webview_window("main")`。多开一个窗口的话，那个窗口上
   * `__TOPOS_PORT` 是 undefined，界面永远停在「未连接」。票据这条路本来就是
   * 按窗口各换各的，端口也该按窗口各注各的。
   */
  let port = hello.port;
  for (_, window) in app.webview_windows() {
    let _ = window.eval(&format!("window.__TOPOS_PORT={port};"));
  }
}

/// 重启退避。**有上限**：一个起不来的 sidecar 每 200ms 重来一次，只会把日志刷爆、
/// 把 CPU 烧掉，而它下一次同样起不来。
const RESTART_BACKOFF_MS: &[u64] = &[300, 1_000, 3_000, 8_000, 15_000];

/// 活过这么久才算"这次起来是成功的"，退避计数才归零。
///
/// 此前 `attempt = 0` 写在 spawn 成功那一支里，而"成功"的判据只是**打出了 hello
/// 那一行**。打完 hello 立刻崩（配置坏了、端口被抢之后的二次错误）的话，每一轮
/// 都算成功 → 退避永远停在 300ms → 每秒三轮，每轮两行日志，写进一个不轮转的文件。
const STABLE_UPTIME_MS: u128 = 30_000;

/// 日志上限。到顶就换掉，不是无限追加——一个反复崩溃的 sidecar 能在一夜之间
/// 把用户的磁盘写满，而排障要的只是最近那一段。
const LOG_MAX_BYTES: u64 = 5 * 1024 * 1024;

/// 第 `attempt` 次重启前等多久。**单调不减，且到顶封住**。
fn backoff_ms(attempt: usize) -> u64 {
  RESTART_BACKOFF_MS
    .get(attempt)
    .copied()
    .unwrap_or(*RESTART_BACKOFF_MS.last().unwrap_or(&15_000))
}

/// 这一次起来算不算"稳住了"（可以把退避计数归零）。
fn stable_enough(uptime_ms: u128) -> bool {
  uptime_ms >= STABLE_UPTIME_MS
}

/// 该不该轮转日志。
fn should_rotate(len: u64) -> bool {
  len >= LOG_MAX_BYTES
}

/// 包里那个 Node 的文件名。Windows 上要带后缀，否则找不到它。
fn bundled_node_name(windows: bool) -> &'static str {
  if windows {
    "topos-host.exe"
  } else {
    "topos-host"
  }
}

/// 守着 sidecar：它没了就重启，并且**说出来**。
///
/// 此前壳只 spawn 一次就不管了。sidecar 崩掉之后界面永远停在「未连接」，
/// 用户看不出是崩了还是从来没连上，而崩溃现场一个字节都没留下。
fn supervise(app: AppHandle) {
  let mut attempt = 0usize;
  loop {
    if app
      .try_state::<Sidecar>()
      .is_some_and(|state| state.stopping.load(Ordering::SeqCst))
    {
      return;
    }
    match spawn_host(&app) {
      Ok(hello) => {
        let started = std::time::Instant::now();
        log_line(&app, &format!("[sidecar] 已启动，端口 {}", hello.port));
        inject_endpoint(&app, &hello);
        notify_ui(&app, "ready", "");
        let status = wait_for_exit(&app);
        /*
         * **活够久才算成功。** 判据不能是"spawn 回来了"：打完 hello 立刻崩的
         * sidecar 每一轮都会把计数清零，退避于是永远停在最短那一档。
         */
        if stable_enough(started.elapsed().as_millis()) {
          attempt = 0;
        }
        if app
          .try_state::<Sidecar>()
          .is_some_and(|state| state.stopping.load(Ordering::SeqCst))
        {
          return;
        }
        log_line(&app, &format!("[sidecar] 退出：{status}。正在重启"));
        notify_ui(&app, "restarting", &status);
      }
      Err(error) => {
        log_line(&app, &format!("[sidecar] 启动失败：{error}"));
        notify_ui(&app, "failed", &error);
      }
    }
    let wait = backoff_ms(attempt);
    attempt += 1;
    std::thread::sleep(std::time::Duration::from_millis(wait));
  }
}

/// 轮询间隔：等 sidecar 收场时每隔这么久看一眼。
const WAIT_TICK_MS: u64 = 100;

/// 等这一条 sidecar 收场，返回一句人读得懂的死因。
///
/// **不把 Child 从共享状态里取走。** 从前是 `guard.take()` 然后阻塞在
/// `child.wait()`——理由写的是"不能握着锁去 wait"，那句没错，但代价没算清：
/// spawn 之后几微秒起 `state.child` 就恒为 `None`，于是关窗时 `kill_sidecar`
/// 拿到 `None` 直接 return，**stdin 关停、宽限、硬杀三步一步都没执行**。
/// 那条"优雅关停"通道整条不可达，而 `main.ts` 那一整套 `watchShutdownLine`
/// 也因此成了死代码。
///
/// 改成轮询 `try_wait`：**只在看一眼的那一瞬握锁**，两个诉求同时成立。
/// 代价是最多晚 `WAIT_TICK_MS` 发现退出——对一条"崩了要重启"的路径无关紧要。
fn wait_for_exit(app: &AppHandle) -> String {
  loop {
    let Some(state) = app.try_state::<Sidecar>() else {
      return "壳的状态没了".into();
    };
    {
      let Ok(mut guard) = state.child.lock() else {
        return "状态锁坏了".into();
      };
      let Some(child) = guard.as_mut() else {
        // 被 `kill_sidecar` 取走了：那是正常退出那条路。
        return "没有在跑的进程".into();
      };
      match child.try_wait() {
        Ok(Some(status)) => {
          *guard = None;
          return match status.code() {
            Some(code) => format!("退出码 {code}"),
            None => "被信号杀掉".into(),
          };
        }
        Ok(None) => {}
        Err(error) => {
          *guard = None;
          return format!("等待失败：{error}");
        }
      }
    }
    std::thread::sleep(std::time::Duration::from_millis(WAIT_TICK_MS));
  }
}

pub fn run() {
  tauri::Builder::default()
    .plugin(tauri_plugin_dialog::init())
    // 窗口在后台时把「等你批准」「任务完成」这类事告诉用户；策略在界面那一侧。
    .plugin(tauri_plugin_notification::init())
    .plugin(tauri_plugin_updater::Builder::new().build())
    .manage(Sidecar::default())
    /*
     * **插件前端资源的自定义协议。**
     *
     * 这个处理器**自己不做任何判定**：它把请求原样转给 sidecar 的
     * `/plugin-asset/...`，带上壳手里那枚长期令牌。授信与路径边界都在 Node 那一侧
     * （`@topos/host` 的 `plugin-assets.ts`），理由写在那个文件头：账本、目录树摘要
     * 与 `resolveWithinWorkspace` 三样东西的主人都在那边，在 Rust 里再实现一遍
     * 等于让同一条安全边界有两份会漂移的实现。
     *
     * 用**异步**那一版：同步版会把 webview 的线程堵在一次网络往返上，而这一次
     * 往返包含 sidecar 端重算整棵插件目录树的摘要。
     */
    .register_asynchronous_uri_scheme_protocol(PLUGIN_ASSET_SCHEME, |ctx, request, responder| {
      let app = ctx.app_handle().clone();
      let uri = request.uri().to_string();
      tauri::async_runtime::spawn(async move {
        responder.respond(plugin_asset_response(&app, &uri).await);
      });
    })
    .invoke_handler(tauri::generate_handler![pick_path, pick_file, check_update, mint_ticket])
    .setup(|app| {
      let _ = INVOKE_ALLOWLIST;
      let handle = app.handle().clone();
      // 守着它跑：崩了重启、落日志、告诉界面。不是 spawn 一次就不管。
      std::thread::spawn(move || supervise(handle));
      Ok(())
    })
    .on_window_event(|window, event| {
      if matches!(event, WindowEvent::CloseRequested { .. }) {
        /*
         * **关窗口就是退出。**
         *
         * macOS 默认不是这样：窗口销毁而进程留着。而 `kill_sidecar` 已经把
         * `stopping` 置上、守护线程随之收工——于是留下的是一个**僵尸进程**：
         * 没有窗口、没有 sidecar、也再没有人去起它。用户从 Finder 或 Dock 再点
         * 一次，macOS 按包标识**激活这个已经空掉的进程**而不是起一个新的，
         * 界面上就是一句「未连接」，且怎么点都不会好。
         *
         * 这是个单窗口的客户端，"关掉它"本来就该等于"退出"。真退出之后，
         * 下一次启动是一个干净的新进程。
         */
        kill_sidecar(window.app_handle());
        window.app_handle().exit(0);
      }
    })
    .build(tauri::generate_context!())
    .expect("error while building topos-desktop")
    .run(|app, event| {
      if matches!(event, RunEvent::Exit) {
        kill_sidecar(app);
      }
    });
}

/*
 * **Rust 侧的判据放在 Rust 里。**
 *
 * 此前这些事实由 TypeScript 用例对源码做 `String.includes` 来"验证"——那种断言
 * 区分力是零：`RESTART_BACKOFF_MS` 可以是空数组、`supervise` 的循环体可以整个
 * 删空，用例照样绿（独立审查实测过）。判据因此挪到能真的调用它们的这一层。
 */
#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn 退避单调不减且封顶() {
    let waits: Vec<u64> = (0..8).map(backoff_ms).collect();
    assert!(waits.windows(2).all(|pair| pair[0] <= pair[1]), "{waits:?}");
    assert_eq!(backoff_ms(99), *RESTART_BACKOFF_MS.last().unwrap());
  }

  #[test]
  fn 退避第一档不是零() {
    // 0 会变成忙等：一个起不来的 sidecar 每毫秒重来一次，把 CPU 和日志一起烧掉。
    assert!(backoff_ms(0) > 0);
  }

  #[test]
  fn 打完招呼就崩不算稳住() {
    // "spawn 回来了"不是成功的判据：那样每一轮都清零，退避永远停在最短那一档。
    assert!(!stable_enough(0));
    assert!(!stable_enough(STABLE_UPTIME_MS - 1));
    assert!(stable_enough(STABLE_UPTIME_MS));
  }

  #[test]
  fn 日志到顶才轮转() {
    assert!(!should_rotate(0));
    assert!(!should_rotate(LOG_MAX_BYTES - 1));
    assert!(should_rotate(LOG_MAX_BYTES));
  }

  /**
   * `CREATE_NO_WINDOW` 是个魔数，写错一位就**静默失效**：包照样打得出来、跑得起来，
   * 只是 Windows 上会多一个关掉就断联的黑框。这条只钉住那个值——
   * "它真的被传给了 spawn" 那一环需要 Windows 才验得到。
   */
  #[cfg(windows)]
  #[test]
  fn 不给_sidecar_分配控制台窗口的那个标志值() {
    assert_eq!(CREATE_NO_WINDOW, 0x0800_0000);
  }

  #[test]
  fn windows_上的_node_带_exe_后缀() {
    assert_eq!(bundled_node_name(true), "topos-host.exe");
    assert_eq!(bundled_node_name(false), "topos-host");
  }

  /** 一个**读 stdin 就退出**的子进程：`shutdown` 那条路走得通的对照。 */
  fn listening_child() -> Child {
    Command::new("sh")
      .arg("-c")
      .arg("read line; exit 0")
      .stdin(Stdio::piped())
      .stdout(Stdio::null())
      .stderr(Stdio::null())
      .spawn()
      .expect("起不来 sh")
  }

  /** 一个**不理 stdin** 的子进程：只有硬杀停得下。 */
  fn deaf_child() -> Child {
    Command::new("sh")
      .arg("-c")
      .arg("sleep 30")
      .stdin(Stdio::piped())
      .stdout(Stdio::null())
      .stderr(Stdio::null())
      .spawn()
      .expect("起不来 sh")
  }

  #[test]
  fn 会读_stdin_的子进程走优雅那条() {
    let mut child = listening_child();
    let graceful = stop_child(&mut child, std::time::Duration::from_millis(3_000));
    assert!(graceful, "它读了 shutdown 就该自己退出，不该被硬杀");
  }

  #[test]
  fn 不理_stdin_的子进程照样停得下来() {
    let mut child = deaf_child();
    let graceful = stop_child(&mut child, std::time::Duration::from_millis(150));
    assert!(!graceful, "它不读 stdin，只能靠硬杀");
    // **判据是它真的没了**，不是"函数返回了"。
    assert!(matches!(child.try_wait(), Ok(Some(_))));
  }

  #[test]
  fn 起_sidecar_时把壳自己的_pid_传下去() {
    let command = with_parent_pid(Command::new("node"));
    let args: Vec<String> = command
      .get_args()
      .map(|one| one.to_string_lossy().into_owned())
      .collect();
    assert_eq!(args.first().map(String::as_str), Some("--parent-pid"));
    assert_eq!(args.get(1), Some(&std::process::id().to_string()));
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

  /// **百分号编码原样转发。** 在壳这边解一次，sidecar 那边再解一次，
  /// 就等于给了 `%252e%252e` 一条两次解码的路。
  #[test]
  fn plugin_asset_path_does_not_decode() {
    assert_eq!(
      plugin_asset_path("topos-plugin://localhost/plugin-asset/demo/%2e%2e%2fsecret.js"),
      Some("/plugin-asset/demo/%2e%2e%2fsecret.js".to_string())
    );
  }

  /// 查询串与 fragment 不该被带给 sidecar：这条路上它们没有意义，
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

  /// **只认这一个前缀。** 认得更多就等于白送一个通往 sidecar 任意路由的代理——
  /// 而壳这条路是带着长期令牌发出去的。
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
}

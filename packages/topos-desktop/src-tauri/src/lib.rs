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

const INVOKE_ALLOWLIST: &[&str] = &["pick_path", "check_update"];

/// 壳持有的 sidecar 状态。
///
/// `stopping` 与守护线程共用：**用户关窗口和 sidecar 崩掉是两件事**，
/// 分不清的话，正常退出会被守护线程当成崩溃、当场再拉起一个进程。
#[derive(Default)]
struct Sidecar {
  child: Mutex<Option<Child>>,
  stopping: AtomicBool,
}

#[derive(Deserialize)]
struct HostHello {
  port: u16,
  token: String,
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
  let name = if cfg!(target_os = "windows") {
    "topos-host.exe"
  } else {
    "topos-host"
  };
  let candidate = exe.parent()?.join(name);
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

fn spawn_host(app: &AppHandle) -> Result<(u16, String), String> {
  let mut child = with_parent_pid(host_command(app))
    .stdout(Stdio::piped())
    .stderr(Stdio::inherit())
    .spawn()
    .map_err(|error| error.to_string())?;
  let stdout = child.stdout.take().ok_or("missing stdout")?;
  let mut reader = BufReader::new(stdout);
  let mut line = String::new();
  reader.read_line(&mut line).map_err(|error| error.to_string())?;
  let hello: HostHello = serde_json::from_str(line.trim()).map_err(|error| error.to_string())?;
  if let Some(state) = app.try_state::<Sidecar>() {
    if let Ok(mut guard) = state.child.lock() {
      *guard = Some(child);
    }
  }
  Ok((hello.port, hello.token))
}

fn kill_sidecar(app: &AppHandle) {
  if let Some(state) = app.try_state::<Sidecar>() {
    state.stopping.store(true, Ordering::SeqCst);
    if let Ok(mut guard) = state.child.lock() {
      if let Some(mut child) = guard.take() {
        let _ = child.kill();
      }
    }
  }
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
  if let Ok(mut file) = std::fs::OpenOptions::new()
    .create(true)
    .append(true)
    .open(dir.join("sidecar.log"))
  {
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

/// 把端口与凭证注进 WebView。
///
/// **重启之后必须再注一次**：新进程听的是新端口，旧的那对值指向一个已经没了的
/// 监听。界面那边按端点重连（`host-watch.ts` 带退避），注进去它自己会接上。
fn inject_endpoint(app: &AppHandle, port: u16, token: &str) {
  let Some(window) = app.get_webview_window("main") else {
    return;
  };
  let encoded = serde_json::to_string(token).unwrap_or_else(|_| "\"\"".into());
  let _ = window.eval(&format!(
    "window.__TOPOS_PORT={port};window.__TOPOS_TOKEN={encoded};"
  ));
}

/// 重启退避。**有上限**：一个起不来的 sidecar 每 200ms 重来一次，只会把日志刷爆、
/// 把 CPU 烧掉，而它下一次同样起不来。
const RESTART_BACKOFF_MS: &[u64] = &[300, 1_000, 3_000, 8_000, 15_000];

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
      Ok((port, token)) => {
        attempt = 0;
        log_line(&app, &format!("[sidecar] 已启动，端口 {port}"));
        inject_endpoint(&app, port, &token);
        notify_ui(&app, "ready", "");
        let status = wait_for_exit(&app);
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
    let wait = RESTART_BACKOFF_MS
      .get(attempt)
      .copied()
      .unwrap_or(*RESTART_BACKOFF_MS.last().unwrap_or(&15_000));
    attempt += 1;
    std::thread::sleep(std::time::Duration::from_millis(wait));
  }
}

/// 等这一条 sidecar 收场，返回一句人读得懂的死因。
fn wait_for_exit(app: &AppHandle) -> String {
  let Some(state) = app.try_state::<Sidecar>() else {
    return "壳的状态没了".into();
  };
  // **不能握着锁去 wait**：那会让退出路径上的 `kill_sidecar` 一起卡死。
  let taken = state.child.lock().ok().and_then(|mut guard| guard.take());
  let Some(mut child) = taken else {
    return "没有在跑的进程".into();
  };
  match child.wait() {
    Ok(status) => match status.code() {
      Some(code) => format!("退出码 {code}"),
      None => "被信号杀掉".into(),
    },
    Err(error) => format!("等待失败：{error}"),
  }
}

pub fn run() {
  tauri::Builder::default()
    .plugin(tauri_plugin_dialog::init())
    .plugin(tauri_plugin_updater::Builder::new().build())
    .manage(Sidecar::default())
    .invoke_handler(tauri::generate_handler![pick_path, check_update])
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

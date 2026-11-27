//! Tauri 薄壳：窗口、对话框、更新器、**连常驻后台服务**。
//! 领域 API 全部走后台服务，本文件不得新增业务 invoke。
//!
//! ## 这一轮拆掉了什么
//!
//! 壳**不再 spawn 自己的 sidecar**。从前那条路是：spawn 一个子进程 → 从它的 stdout
//! 读一行拿到端口与长期令牌 → 用 `supervise` 守着它、崩了就按退避表重启 → 把它的
//! stderr 逐行转进 `sidecar.log` → 关窗时 `kill_sidecar` 把它带走。
//!
//! 那一整套里只有一样被判定为必须留下：**壳退出时要把自己拉起来的那个后台服务停掉**
//! ——但停法换了。曾经有一轮它连这一样也没有（配的是"关掉应用之后后台作业继续跑"），
//! 后果是没有任何普通用户够得着的动作能停掉后台服务，新版本发布后旧桌面端卸不掉；
//! 现在后台运行由用户明确控制：普通关窗仍收场；开启「允许锁屏运行」后关窗只隐藏，
//! 托盘里的「退出梅莉」才执行完整收场。理由与停法写在 {@link shutdown} 与
//! {@link request_shutdown} 上。于是那三样东西各有去处：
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

mod background_notifications;
#[cfg(target_os = "macos")]
mod macos_notifications;
mod daemon;
mod log_stamp;
#[path = "dock-icon.rs"]
mod dock_icon;
#[path = "native-ports.rs"]
mod native_ports;
#[path = "focus-guard.rs"]
mod focus_guard;
#[path = "content-window.rs"]
mod content_window;
#[path = "content-placement.rs"]
mod content_placement;
#[path = "window-lifecycle.rs"]
mod window_lifecycle;
mod lifecycle;
mod quit;
mod startup_diagnostics;
mod system_preferences;
#[path = "file-dialogs.rs"]
mod file_dialogs;
#[path = "status-window.rs"]
mod status_window;
#[path = "summary-window.rs"]
mod summary_window;
#[cfg(target_os = "windows")]
#[path = "windows-notifications.rs"]
mod windows_notifications;
#[cfg(target_os = "windows")]
#[path = "native-material-windows.rs"]
mod native_material_windows;
#[cfg(any(target_os = "windows", test))]
mod taskbar_icon;
mod tray_icon;
// 建窗底色只在 Windows 上接线（其余平台的窗口仍由配置建），纯函数在各平台都编译以便 `cargo test`。
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
mod window_background;
mod window_rescue;
mod shortcuts;

use std::io::Write;
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime};
#[path = "online-update.rs"]
mod online_update;

use tauri::path::BaseDirectory;
use tauri::{
  menu::{Menu, MenuItem},
  tray::TrayIconBuilder,
  AppHandle, Manager, RunEvent, WindowEvent,
};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};
use tauri_plugin_autostart::MacosLauncher;

use daemon::{
  attach_plugin_catalog, bootstrap_request, classify_endpoint, daemon_command, demote_unanswered, detach,
  endpoint_launcher, failure_from_reason, hide_console, offers_restart, poll_until_gone, port_answers,
  process_alive, read_side_message, reason_key, same_launcher, terminate, EndpointRead, Failure, Launcher,
};
use quit::{OpenRequest, QuitGate, QuitHost};

const INVOKE_ALLOWLIST: &[&str] = &[
  "desktop_summary_ready",
  "desktop_safe_restart",
  "desktop_content_window_reveal",
  "desktop_content_window_discard",
  "desktop_content_window_target",
  "desktop_content_window_show",
  "desktop_content_window_create",
  "desktop_window_identity_read",
  "desktop_window_identity_remember",
  "desktop_dock_state",
  "desktop_dock_select",
  "desktop_native_ports",
  "desktop_focus_guard_state",
  "read_json_file",
  "save_text_file",
  "open_directory",
  "configure_status_window",
  "status_window_displays",
  "open_task_window",
  "pick_path",
  "pick_file",
  "pick_upload_files",
  "check_update",
  "desktop_update",
  "host_port",
  "mint_ticket",
  "open_external",
  "desktop_system_state",
  "set_autostart",
  "set_keep_awake",
  "set_background_enabled",
  "request_notification_permission",
  "set_window_shortcut",
  "toggle_fullscreen",
  "native_material_status",
  "set_window_theme",
];

#[tauri::command]
async fn desktop_content_window_create(app: AppHandle, surface_ref: Option<String>) -> Result<String, String> { content_window::create(&app, surface_ref.unwrap_or_else(|| "content".into())).await }
#[tauri::command]
fn desktop_summary_ready(window: tauri::WebviewWindow) -> Result<(), String> { summary_window::ready(window) }
#[tauri::command]
fn desktop_safe_restart(app: AppHandle) { lifecycle::request_exit(app, true); }
#[tauri::command]
async fn desktop_content_window_target(app: AppHandle, label: String) -> Result<String, String> { content_window::target(&app, label).await }
#[tauri::command]
fn desktop_content_window_show(window: tauri::WebviewWindow) -> Result<(), String> { content_window::show(window) }
#[tauri::command]
fn desktop_content_window_reveal(app: AppHandle, window_id: String) -> Result<(), String> { content_window::reveal(app, window_id) }
#[tauri::command]
async fn desktop_content_window_discard(app: AppHandle, label: String) -> Result<(), String> { content_window::discard(app, label).await }

#[tauri::command]
fn desktop_window_identity_read(window: tauri::WebviewWindow) -> Result<Option<window_lifecycle::WindowIdentity>, String> { window_lifecycle::read(&window) }
#[tauri::command]
fn desktop_window_identity_remember(window: tauri::WebviewWindow, identity: window_lifecycle::WindowIdentity) -> Result<(), String> { window_lifecycle::remember(&window, identity) }

#[tauri::command]
fn desktop_dock_state(app: AppHandle) -> dock_icon::DockState { dock_icon::desktop_dock_state(app) }
#[tauri::command]
async fn desktop_dock_select(app: AppHandle, asset_id: String) -> Result<(), String> { dock_icon::desktop_dock_select(app, asset_id).await }
#[tauri::command]
fn desktop_native_ports() -> native_ports::NativePortAvailability { native_ports::desktop_native_ports() }
#[tauri::command]
fn desktop_focus_guard_state(app: AppHandle) -> focus_guard::FocusGuardState { focus_guard::state(&app) }

#[tauri::command]
fn set_window_shortcut(app: AppHandle, binding: String) -> Result<(), String> {
  shortcuts::set_binding(&app, &binding)
}

#[tauri::command]
fn toggle_fullscreen(app: AppHandle) -> Result<(), String> {
  shortcuts::toggle_fullscreen(&app)
}

#[tauri::command]
fn native_material_status(status: tauri::State<'_, NativeMaterialStatus>) -> bool {
  status.0
}

struct NativeMaterialStatus(bool);

/// 侧栏用不用系统材质。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum SidebarMaterial {
  /// 申请系统材质，成功才向网页报告可用。
  Native,
  /// 不申请任何材质 API，窗口不透明，网页走实色档。
  Solid,
}

/**
 * **按平台判定侧栏材质，全壳只此一处。**
 *
 * 只有 macOS 申请（Sidebar 材质）。Windows 全系实色——用户 2026-10-30 裁决推翻了 #348 的
 * Windows 材质（topos-windows-solid-sidebar）；`native-material-windows.rs` 原样保留，回退时把
 * `"windows"` 加回 `Native` 一格，并把 `tauri.windows.conf.json` 改回透明窗口。两格必须一起改：
 * 只改这里会在不透明窗口上报材质可用，只改配置会在没有材质的透明窗口里露出桌面。
 * 壳建窗的底色（`create_main_window`）也以这里为判据（{@link main_window_background}），回退时不必另改。
 */
fn sidebar_material_for(os: &str) -> SidebarMaterial {
  match os {
    "macos" => SidebarMaterial::Native,
    _ => SidebarMaterial::Solid,
  }
}

fn install_native_material(app: &tauri::App) -> bool {
  if sidebar_material_for(std::env::consts::OS) == SidebarMaterial::Solid {
    return false;
  }
  let Some(window) = app.get_webview_window("main") else {
    return false;
  };
  match apply_native_material(&window) {
    Ok(()) => true,
    Err(error) => {
      eprintln!("原生侧栏材质安装失败：{error}");
      false
    }
  }
}

/**
 * **壳建主窗口时覆盖不覆盖配置里的底色，同样以 {@link sidebar_material_for} 为判据。**
 *
 * 判为实色：按外观偏好取不透明底（`opaque` 只在这时才调，偏好也只在这时才读），治暗色启动白闪。
 * 判为原生材质：返回 `None`，不覆盖——`background_color` 同时作用于窗口层与 WebView 层，不透明色会盖住系统材质，
 * 透明窗口配置里的 `#00000000` 必须原样留给材质。有了这一格，回退 Windows 材质才真的只改判定与窗口配置两处。
 */
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
fn main_window_background(
  material: SidebarMaterial,
  opaque: impl FnOnce() -> tauri::window::Color,
) -> Option<tauri::window::Color> {
  match material {
    SidebarMaterial::Native => None,
    SidebarMaterial::Solid => Some(opaque()),
  }
}

#[cfg(target_os = "macos")]
fn apply_native_material(window: &tauri::WebviewWindow) -> Result<(), String> {
  use window_vibrancy::{apply_vibrancy, NSVisualEffectMaterial, NSVisualEffectState};

  apply_vibrancy(window, NSVisualEffectMaterial::Sidebar, Some(NSVisualEffectState::Active), None)
    .map_err(|error| error.to_string())
}

#[cfg(target_os = "windows")]
fn apply_native_material(window: &tauri::WebviewWindow) -> Result<(), String> {
  native_material_windows::install(window)
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
fn apply_native_material(_window: &tauri::WebviewWindow) -> Result<(), String> {
  Err("当前平台没有侧栏原生材质".to_string())
}

/**
 * **主窗口统一由壳创建，在构造阶段应用底色与激活点击策略。**
 *
 * 主配置中这扇窗口为 `create: false`：配置里的窗口在 `setup` 之前就已建好并显示，
 * 那时再改底色已经晚了一帧——暗色档用户启动时先见的那一帧浅色正是它（topos-windows-solid-sidebar
 * 裁决 2）。其余字段原样取自配置，判为实色时只多一格底色（判为原生材质时不覆盖，见 {@link main_window_background}）；
 * 取色规则全在 `window_background.rs`。
 *
 * 数据根与后台服务同一条解析（{@link data_root}）：盘上那份 `desktop/config.json` 就是界面写回外观偏好的地方。
 */
fn create_main_window(app: &tauri::App) -> Result<(), Box<dyn std::error::Error>> {
  let config = app
    .config()
    .app
    .windows
    .iter()
    .find(|one| one.label == "main")
    .ok_or("配置里没有主窗口")?
    .clone();
  let builder = tauri::WebviewWindowBuilder::from_config(app.handle(), &config)?;
  #[cfg(target_os = "macos")]
  let builder = {
    let requested = focus_guard::requested(app.handle());
    focus_guard::applied(requested);
    builder.accept_first_mouse(!requested)
  };
  let background = main_window_background(sidebar_material_for(std::env::consts::OS), || {
    window_background::background_for_data_root(
      data_root(app.handle()).as_deref(),
      window_background::system_scheme(),
    )
  });
  match background {
    Some(color) => builder.background_color(color),
    None => builder,
  }
  .build()?;
  Ok(())
}

#[tauri::command]
fn set_window_theme(app: AppHandle, source: String) -> Result<(), String> {
  let theme = match source.as_str() {
    "light" => Some(tauri::Theme::Light),
    "dark" => Some(tauri::Theme::Dark),
    "system" => None,
    _ => return Err("未知的外观偏好".to_string()),
  };
  for (_, window) in app.webview_windows() {
    window.set_theme(theme).map_err(|error| error.to_string())?;
  }
  Ok(())
}

/// 允许交给系统去打开的协议。**白名单，不是黑名单。**
///
/// 这条闸防的是「模型写出来的链接」：转录里那些 `<a>` 的地址由模型生成，而
/// `file://` 能拉起本机文件、`javascript:` 在某些平台的处理器里会被当成脚本、
/// 已注册的自定义协议还可能直接启动对应应用。
/// 黑名单挡不住下一个没听说过的协议，白名单能。
const OPENABLE_SCHEMES: &[&str] = &["http://", "https://", "mailto:"];

/// 插件前端资源那条自定义协议的名字。CSP 的 `script-src` 里放行的就是它。
const PLUGIN_ASSET_SCHEME: &str = "topos-plugin";

/// 这一轮连上的那个后台服务：端口 + 会话凭证。
///
/// **会话凭证只存在这里**：不进页面、不落盘、不写日志。它是引导凭据兑来的那一把
/// （`bootstrap-credential.ts`），权限等同控制面全部方法，因此页面只拿得到端口；
/// 要连接就来换一张一次性票据（`mint_ticket`）。
#[derive(Clone, PartialEq, Eq)]
struct Session {
  port: u16,
  token: String,
}

/// 壳持有的后台服务状态。
#[derive(Default)]
struct Daemon {
  session: Mutex<Option<Session>>,
  /// **本进程拉起来的那个后台服务的句柄。只装自己拉起来的那一个。**
  ///
  /// 上一轮这里刻意是空的（"不留下任何够得着那个进程的东西"），配的是"关掉应用之后
  /// 后台作业继续跑"那条产品决定。合起来的后果是**没有任何普通用户够得着的动作能停
  /// 掉后台服务**：壳退出不带走它、关停行的对端被 `Stdio::null()` 掐掉、
  /// `host.shutdown` 要的会话凭证早被旧壳兑走。新版本发布后旧桌面端因此卸不掉。
  ///
  /// 句柄必须留着，给普通关窗与托盘「退出梅莉」提供完整收场。后台模式的关窗不会调用
  /// `shutdown`，因此宿主与壳一起继续运行；用户明确退出时才取走这一格。
  child: Mutex<Option<std::process::Child>>,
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
  /** 关主窗口时是否转入后台。与唤醒锁共用同一项用户偏好。 */
  background_enabled: AtomicBool,
  /** 进程级唤醒锁。落在壳里，壳退出时由 RAII 自动释放。 */
  keep_awake: Mutex<Option<keepawake::KeepAwake>>,
  /** Rust 后台通知观察者只启动一份，不随 WebView 的生命周期重建。 */
  notification_monitor_started: AtomicBool,
  /**
   * 系统托盘装上了没有。**关窗策略要看它**（见 `close_behavior`）。
   *
   * 缺省 `false` 是安全的那一侧：真装上了 `setup` 会把它置为 `true`。
   */
  tray_installed: AtomicBool,
  /**
   * **「正在退出」门闩**（`quit.rs`）。关上之后，凡是可能把后台服务重新拉起来的入口一律不动作：
   * `mint_ticket`、`reconnect`、`connect_and_report`、`connect_once`、`adopt`、`show_main_window`
   * 与单实例回调。诊断第 5 条那条重拉链（页面断线重连 → 要票 → 重连 → 读不到记录 → 拉起）
   * 就断在这里。
   */
  quit: QuitGate,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct DesktopSystemState {
  autostart: bool,
  notification_permission: &'static str,
}

#[tauri::command]
async fn desktop_system_state(app: AppHandle) -> Result<DesktopSystemState, String> {
  Ok(DesktopSystemState {
    autostart: system_preferences::autostart_enabled(&app)?,
    notification_permission: system_preferences::notification_permission().await?.key(),
  })
}

#[tauri::command]
fn set_autostart(app: AppHandle, enabled: bool) -> Result<(), String> {
  system_preferences::set_autostart(&app, enabled)
}

#[tauri::command]
async fn request_notification_permission(_app: AppHandle) -> Result<&'static str, String> {
  system_preferences::request_notification_permission()
    .await
    .map(|permission| permission.key())
}

#[tauri::command]
fn set_keep_awake(state: tauri::State<'_, Daemon>, enabled: bool) -> Result<(), String> {
  let mut slot = state.keep_awake.lock().map_err(|error| error.to_string())?;
  if enabled && slot.is_none() {
    let guard = keepawake::Builder::default()
      .display(false)
      .idle(true)
      .sleep(false)
      .reason("梅莉正在执行后台任务")
      .app_name("梅莉")
      .app_reverse_domain("dev.topos.desktop")
      .create()
      .map_err(|error| error.to_string())?;
    *slot = Some(guard);
  } else if !enabled {
    *slot = None;
  }
  Ok(())
}

#[tauri::command]
fn set_background_enabled(state: tauri::State<'_, Daemon>, enabled: bool) -> Result<(), String> {
  if enabled {
    let held = state.keep_awake.lock().map_err(|error| error.to_string())?;
    background_activation_allowed(held.is_some())?;
  }
  state.background_enabled.store(enabled, Ordering::SeqCst);
  Ok(())
}

fn background_activation_allowed(keep_awake_held: bool) -> Result<(), String> {
  if keep_awake_held {
    Ok(())
  } else {
    Err("设备唤醒锁尚未生效，不能进入后台运行。".into())
  }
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

/// 页面重载后，`window.eval` 注入的端口会随 JavaScript 上下文一起消失。
///
/// 端口不是凭证，可以按需重新读取；长期会话凭证仍只留在 Rust 进程里。
#[tauri::command]
fn host_port(app: AppHandle) -> Result<u16, String> {
  session_of(&app)
    .map(|session| session.port)
    .ok_or_else(|| ticket_without_session(app.try_state::<Daemon>().as_deref(), || reconnect(&app)))
}

/// 向后台服务发一条带会话凭证的 GET。**凭证走请求头，不走 URL**：
/// URL 会进日志、进 referrer、进崩溃转储，而请求头不会。
fn daemon_get(session: &Session, path: &str) -> reqwest::RequestBuilder {
  daemon::loopback_client()
    .get(format!("http://127.0.0.1:{}{}", session.port, path))
    .header("x-topos-token", &session.token)
}

fn clear_session_if_current(slot: &mut Option<Session>, failed: &Session) -> bool {
  if slot.as_ref() != Some(failed) {
    return false;
  }
  *slot = None;
  true
}

/**
 * 后台服务不可达或拒绝了当前凭证。
 *
 * 后台退出时旧端口也可能直接拒绝连接，来不及返回 401。只丢弃发出这次请求的
 * 会话，防止迟到的请求失败把并发重连刚换来的会话清掉。
 */
fn forget_session(app: &AppHandle, failed: &Session) -> bool {
  let Some(state) = app.try_state::<Daemon>() else {
    return false;
  };
  let Ok(mut slot) = state.session.lock() else {
    return false;
  };
  let cleared = clear_session_if_current(&mut slot, failed);
  if cleared {
    log_line(app, "[后台服务] 会话已失效，下次连接将重新申请");
  }
  cleared
}

fn recover_ticket_transport<T>(
  result: Result<T, reqwest::Error>,
  invalidate: impl FnOnce() -> bool,
  reconnect: impl FnOnce(),
) -> Result<T, String> {
  result.map_err(|error| {
    // reqwest 将读取响应正文时的提前断开包装成 decode。JSON 解析在此函数之外进行。
    let request_failed = error.is_request() || error.is_connect();
    if request_failed || error.is_timeout() || error.is_decode() {
      if invalidate() {
        reconnect();
      }
      "后台服务连接已断开，正在重新连接。".to_owned()
    } else {
      error.to_string()
    }
  })
}

#[derive(serde::Deserialize)]
struct MintedTicket {
  ticket: String,
}

/// 换一张**只够建一条 WebSocket、用过即废**的握手票据。
///
/// 这是页面唯一的取证途径。它换来的那条连接与壳手里那把会话凭证换来的是同一条
/// 控制面，**权限一字不差**——这条 invoke 买到的是"页面上不驻留长期凭证"，
/// 不是"页面里的代码够不到控制面"。后者要一层真的隔离，本轮没做：主 realm 里的
/// embedded 插件界面同样调得到这条命令，因此 embedded 只给内置插件、按完全信任对待；
/// 放开非内置来源前必须先给这条命令与其余 IPC 做调用来源隔离。裁决写在
/// `openspec/changes/topos-unified-plugin-boundary/design.md` §23.30「执行域安全裁决」。
#[tauri::command]
async fn mint_ticket(app: AppHandle) -> Result<String, String> {
  let Some(session) = session_of(&app) else {
    return Err(ticket_without_session(
      app.try_state::<Daemon>().as_deref(),
      || reconnect(&app),
    ));
  };
  let invalidate = || forget_session(&app, &session);
  let recover = || reconnect(&app);
  let response = recover_ticket_transport(
    daemon_get(&session, "/ticket")
      .timeout(std::time::Duration::from_secs(5))
      .send()
      .await,
    invalidate,
    recover,
  )?;
  if !response.status().is_success() {
    let status = response.status().as_u16();
    if status == 401 {
      forget_session(&app, &session);
    }
    return Err(format!("后台服务回了 {status}"));
  }
  let body = recover_ticket_transport(response.bytes().await, invalidate, recover)?;
  let minted: MintedTicket = serde_json::from_slice(&body).map_err(|error| error.to_string())?;
  if minted.ticket.is_empty() {
    return Err("后台服务给了一张空票。".to_string());
  }
  Ok(minted.ticket)
}

/**
 * 手里没有会话凭证时要票：**再连一次**，而不是就此作罢。这条路是 {@link forget_session}
 * 之后唯一的恢复机会——页面的重连退避会再来要票。
 *
 * **正在退出时不连。** 退出时会话凭证先被清掉，而页面在窗口隐藏之后仍在跑、仍会重连：
 * 不拦的话，这里就是退出途中把后台服务重新拉起来的第一环（诊断第 5 条）。
 */
fn ticket_without_session(state: Option<&Daemon>, reconnect: impl FnOnce()) -> String {
  if !state.is_some_and(|one| one.quit.is_closed()) {
    reconnect();
  }
  "尚未连接到后台服务。".to_string()
}

/// 从自定义协议的 URI 里取出插件资源或已签发 Surface 会话路径。
///
/// 两个平台的形态不一样，都得认：
///  - macOS / Linux：`topos-plugin://localhost/plugin-asset/<id>/<path>`
///  - Windows（WebView2）：`http://topos-plugin.localhost/plugin-asset/<id>/<path>`
///  - 嵌入式界面：两种源下的 `/plugin-surface/<session>/<path>`
///
/// **只认这两个前缀**，其余一律不转发——这条协议存在的唯一理由就是插件资源，
/// 让它能指向后台服务上任意一条路由等于白送一个代理。
fn plugin_asset_path(uri: &str) -> Option<String> {
  let (prefix, rest) = ["/plugin-asset/", "/plugin-surface/"]
    .into_iter()
    .find_map(|prefix| uri.split_once(prefix).map(|(_, rest)| (prefix, rest)))?;
  if rest.is_empty() {
    return None;
  }
  // 查询串与 fragment 在这条路上没有意义，且不该被原样带给后台服务。
  let clean = rest.split(['?', '#']).next().unwrap_or(rest);
  (!clean.is_empty()).then(|| format!("{prefix}{clean}"))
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
  let response = match daemon_get(&session, &path).send().await {
    Ok(one) => one,
    Err(error) => return asset_refusal(502, &error.to_string()),
  };
  let status = response.status().as_u16();
  if status == 401 {
    forget_session(app, &session);
  }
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
async fn read_json_file(app: AppHandle) -> Result<Option<file_dialogs::TextFile>, String> {
  tauri::async_runtime::spawn_blocking(move || file_dialogs::read_json(&app))
    .await.map_err(|error| error.to_string())?
}

#[tauri::command]
async fn save_text_file(app: AppHandle, name: String, text: String) -> Result<bool, String> {
  tauri::async_runtime::spawn_blocking(move || file_dialogs::save_text(&app, name, text))
    .await.map_err(|error| error.to_string())?
}

#[tauri::command]
async fn open_directory(app: AppHandle, path: String, parent: bool) -> Result<(), String> {
  file_dialogs::open_directory(&app, path, parent)
}

#[tauri::command]
async fn configure_status_window(app: AppHandle, enabled: bool, position: String, display: Option<String>) -> Result<(), String> {
  status_window::configure(&app, enabled, position, display).await
}

#[tauri::command]
fn status_window_displays(app: AppHandle) -> Result<Vec<status_window::Display>, String> {
  status_window::displays(&app)
}

#[tauri::command]
fn open_task_window(app: AppHandle, workspace_id: String, session_id: String) -> Result<(), String> {
  status_window::open_task(&app, workspace_id, session_id)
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

/// 选一个文件，**回它在盘上的路径**。
///
/// 为什么不用 webview 里的 `<input type="file">`：那里拿到的 `File` 说不出自己在
/// 哪，于是安装只能走「读进内存 → base64（+37%）→ JSON 串 → 控制面 → 解码 →
/// 写回盘」。而后台服务的 `installSkills` 要的本来就是一条路径——那一整圈上
/// 实测出过两处毛病（控制面的消息上限对单帧形同虚设、接收是 O(n²)）。
///
#[tauri::command]
async fn pick_file(app: AppHandle) -> Result<Option<String>, String> {
  Ok(
    app
      .dialog()
      .file()
      .blocking_pick_file()
      .map(|path| path.to_string()),
  )
}

/// 选**要作为附件上传的文件**，回它们在盘上的路径。
///
/// 与 `pick_file` 分成两条，是因为这一条保留系统对话框的多选语义。
///
/// 为什么必须有这条：webview 里的 `File` 说不出自己在盘上的位置，于是附件此前只能
/// 「读进内存 → base64（+33%）→ 单帧 JSON-RPC」。一份 200 MB 的附件在那条路上会让
/// webview 主线程同步序列化几百 MB 字符串——界面全无反应，随后进程被系统按内存杀掉，
/// 整个壳重启。单文件选择早就改成走路径了，附件这条一直没跟上。
///
/// **多选**：输入框那枚回形针本来就是 `multiple`，回一条路径等于顺手砍掉一个既有能力。
///
/// 壳只负责"用户挑了哪几份"，挑完做什么它一个字都不知道——落盘仍旧走后台服务的
/// `workspace.upload-path`。
#[tauri::command]
async fn pick_upload_files(app: AppHandle) -> Result<Option<Vec<String>>, String> {
  Ok(
    app
      .dialog()
      .file()
      .blocking_pick_files()
      .map(|paths| paths.into_iter().map(|path| path.to_string()).collect()),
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
async fn check_update(app: AppHandle) -> Result<bool, String> {
  let state = online_update::command(app, "check".into(), None).await?;
  if state["phase"] == "failed" { return Err(state["error"].as_str().unwrap_or("更新检查未完成，请重试。").into()); }
  Ok(matches!(state["phase"].as_str(), Some("available" | "ready")))
}
#[tauri::command]
async fn desktop_update(app: AppHandle, action: String, enabled: Option<bool>) -> Result<serde_json::Value, String> { online_update::command(app, action, enabled).await }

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
/// 没有任务存储、没有调度器，写的是 `<home>/daemon/instance.json`，而壳读的
/// `daemon.json` 压根不会出现。现象是壳成功 spawn、子进程打印「已启动」、
/// 然后壳在这里轮询 30 秒超时。
fn bundled_host_entry(app: &AppHandle) -> Option<PathBuf> {
  app
    .path()
    .resolve("sidecar/bin/topos-host.mjs", BaseDirectory::Resource)
    .ok()
    .filter(|path| path.is_file())
}

/// 从两种落点中选出本次真正交给宿主的插件目录。
///
/// `tauri dev` 会把资源**增量**铺进 `target/debug`，但不会清掉上一轮留下的文件。
/// 插件目录的生产依赖摘要覆盖整棵依赖树；旧文件混进来后，完整性校验会正确地拒绝所有
/// 插件。开发版因此优先使用 `build-sidecar.mjs` 刚生成的源目录。发行版仍只认随包资源，
/// 绝不能把构建机上的绝对路径带进产品。
fn plugin_catalog_from_paths(
  packaged: Option<PathBuf>,
  source: &std::path::Path,
  prefer_source: bool,
) -> Option<PathBuf> {
  let valid = |path: PathBuf| path.join("plugin-catalog.json").is_file().then_some(path);
  if prefer_source {
    valid(source.to_path_buf()).or_else(|| packaged.and_then(valid))
  } else {
    packaged.and_then(valid)
  }
}

/// 独立插件目录根。目录文件与插件包都由同一份发行策略在构建期生成。
fn bundled_plugin_catalog(app: &AppHandle) -> Option<PathBuf> {
  let packaged = app
    .path()
    .resolve("plugin-catalog", BaseDirectory::Resource)
    .ok();
  let source = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("plugin-catalog");
  plugin_catalog_from_paths(packaged, &source, cfg!(debug_assertions))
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
  read_endpoint_with(root, &process_alive)
}

/// **端点判定的唯一一条管线**：读原文 → 分档（`alive` 判记录里的进程号）→ 端口不应答的降级。
/// 平时读记录与拉起后的轮询（{@link await_endpoint}）只在「怎么判活」上不同，其余必须是同一份——
/// 在这里加一道判据，两条路同时生效。
fn read_endpoint_with(root: &std::path::Path, alive: &dyn Fn(u32) -> bool) -> EndpointRead {
  demote_unanswered(classify_endpoint(endpoint_raw(root).as_deref(), alive), &port_answers)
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
const LAUNCH_TIMEOUT_MS: u64 = 30_000;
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
 * ## 拉起来之后壳留住它
 *
 * 成功那一支把 `Child` 交给 {@link adopt} 收进状态里——**它是壳日后唯一够得着这个
 * 进程的东西**，关窗时的那一行 `shutdown` 从这个句柄的 stdin 上走（{@link shutdown}）。
 * 它仍然不在壳的进程组里（{@link detach}）：一次组信号（`kill -TERM -<pgid>`、终端的
 * Ctrl-C）不该把它带走，"停它"必须是一个说得出口的动作。
 *
 * 失败的支路都**不 kill**：它先退出了就没有进程可留；等超时时它可能只是起得慢，杀掉一个
 * 正在起来的后台服务，换来的是下一次连接看到一份刚写了一半的记录，所以留住句柄
 * （{@link keep_if_running}）。
 *
 * ## 成功的判据是端点记录，不是"spawn 回来了"
 *
 * 被替掉的那版 `supervise` 犯过这个错（判据是"打出了 hello 那一行"）。这里判的是
 * **它真的把记录写出来了**；子进程在那之前先退出（端口被占、版本更新的实例在跑）
 * 就是明确的失败，且退出码进日志。
 */
fn launch_daemon(app: &AppHandle, root: &std::path::Path) -> Result<EndpointRead, String> {
  let mut command = daemon_command(&launcher_of(app), root);
  if let Some(catalog) = bundled_plugin_catalog(app) {
    attach_plugin_catalog(&mut command, &catalog);
  }
  detach(&mut command);
  hide_console(&mut command);
  /*
   * **stdin 接管子，stdout 接 `null`，stderr 接文件**（{@link startup_diagnostics::host_console_stdio}）。
   *
   * stdin 是壳唯一够得着的那条关停通道（`main.ts` 的 `watchShutdownLine`：一行
   * `shutdown`）。上一轮它也被接到 `null`，于是宿主那一侧守着一条**没有对端**的通道
   * ——`main.ts` 里那句"stdin 是壳本来就握着的那根管子"整整一轮是假话，而关窗时
   * 没有任何一条路停得掉后台服务。这一行就是把对端接回去。
   *
   * 另外两根维持 `null`，理由与上一轮一字不改。尤其是 stderr：接进来就得**在后台
   * 服务的整个寿命里**一直读它，否则管子写满之后它会阻塞在一次写上；而壳一退出，
   * 管子的读端就关了，那一头的写会拿到 `EPIPE`——那是一条**悄悄杀掉后台服务的路**，
   * 与这里要的"说得出口的关停"正相反。它的 stderr 有自己的落点（`health/log.ts`）。
   *
   * stdin 没有这个问题：**壳只写不读，而且只写一行。**
   */
  let console = app
    .path()
    .app_log_dir()
    .map_or_else(|_| Stdio::null(), |dir| startup_diagnostics::host_console_stdio(&dir));
  let mut child = command
    .stdin(Stdio::piped())
    .stdout(Stdio::null())
    .stderr(console)
    .spawn()
    .map_err(|error| launch_failure_text(&error.to_string()))?;
  let started = Instant::now();
  let read = match await_endpoint(root, &mut child, &process_alive, LAUNCH_TIMEOUT_MS) {
    Ok(read) => read,
    Err(text) => {
      if let Some(state) = app.try_state::<Daemon>() {
        keep_if_running(&state, child);
      }
      return Err(text);
    }
  };
  log_line(
    app,
    &format!("[后台服务] 端点已出现，拉起用时 {} ms", started.elapsed().as_millis()),
  );
  if let Some(state) = app.try_state::<Daemon>() {
    adopt(&state, child);
  }
  Ok(read)
}

/**
 * **等超时时它可能只是起得慢：留住句柄，不杀也不丢。** 丢掉会关上 stdin 的写端，宿主读到
 * EOF 就要收场，用户重开应用时什么都连不上；留着则关窗时仍能请它收场。已经退出的不留。
 */
fn keep_if_running(state: &Daemon, mut child: std::process::Child) {
  if matches!(child.try_wait(), Ok(None)) {
    adopt(state, child);
  }
}

/**
 * **轮询等刚拉起的那个写出端点记录**，返回读到的那一份（调用方不必再读一次）。
 *
 * ## 自己拉起的那一个不问外部进程（S2）
 *
 * 判「记录里那个进程号还活着吗」从前一律走 {@link process_alive}——Windows 上那是一次
 * `tasklist` 子进程，每一跳都起一个，冷启动关键路径上至少两次。而记录里的进程号正是手里
 * 这个 `Child` 时，`try_wait` 就是权威答案：它是壳自己的子进程，进程号在它被回收之前不会
 * 被复用。**只有记录不是它写的**（别人留下的旧记录、开发态经包装脚本拉起）才回到
 * `alive`——进程号复用与挂住两条判据的语义都在那一侧，原样保留。判定管线与平时读记录共用
 * {@link read_endpoint_with}，只换判活这一个参数。
 */
fn await_endpoint(
  root: &std::path::Path,
  child: &mut std::process::Child,
  alive: &dyn Fn(u32) -> bool,
  timeout_ms: u64,
) -> Result<EndpointRead, String> {
  let deadline = Instant::now() + Duration::from_millis(timeout_ms);
  let own = child.id();
  loop {
    let exited = child.try_wait().ok().flatten();
    let alive_now = |pid: u32| if pid == own { exited.is_none() } else { alive(pid) };
    let read = read_endpoint_with(root, &alive_now);
    if read.is_reachable() {
      return Ok(read);
    }
    if let Some(status) = exited {
      let code = match status.code() {
        Some(one) => format!("退出码 {one}"),
        None => "被信号终止".to_string(),
      };
      return Err(launch_failure_text(&code));
    }
    if Instant::now() >= deadline {
      return Err(launch_failure_text("等待超时"));
    }
    std::thread::sleep(Duration::from_millis(LAUNCH_TICK_MS));
  }
}

/**
 * **接过刚拉起来的那个进程，并且留住它。**
 *
 * 这一行就是这一整轮改造的那句话本身：**壳对它拉起来的那个后台服务负责到底。**
 * 句柄进状态，关窗时 {@link shutdown} 拿它去发关停行。上一轮这里是 `drop(child)`
 * ——而 Rust 的 `Child::drop` 既不 kill 也不 wait，于是"停掉它"这件事在收场那一侧
 * 连材料都没有，用户手里也就没有任何够得着它的动作。
 *
 * 它收 `&Daemon` 而不是 `AppHandle`，是为了**测得到**：单测里造得出 `Daemon`，
 * `壳退出之后后台服务跟着走了` 那条跨进程用例走的正是 `adopt` → `shutdown` 这一对。
 *
 * ## 已经留着一个的时候
 *
 * 先把旧的那个停掉再换。按需拉起只发生在"记录缺失或陈旧"时（{@link connect_once}），
 * 那时旧的那个多半已经退了——`request_shutdown` 对一个已退的进程是当场返回。而**换**
 * 掉一个还活着的句柄意味着那个进程此后没人够得着，正是本轮要拆的形态。
 */
fn adopt(state: &Daemon, mut child: std::process::Child) {
  // 退出途中才拉起来的那一个（拉起早于门闩关上、写出记录晚于它）：收尾线程已经取过句柄了，
  // 留下它就没人停得掉。当场请它收场。这里在连接线程上，等它不占 UI 线程。
  if state.quit.is_closed() {
    request_shutdown(&mut child);
    return;
  }
  let Ok(mut slot) = state.child.lock() else {
    return;
  };
  let previous = slot.replace(child);
  // 锁先还回去：下面那一步可能要等上几秒，不该把状态锁按在那儿。
  drop(slot);
  if let Some(mut one) = previous {
    request_shutdown(&mut one);
  }
}

/// 发出关停行之后最多等它多久。
///
/// 宿主的收场里最长的一步是**等在飞的后台作业落地**（自带 5 秒
/// 上限），后面几步是关监听、还会话锁、拆运行时、删记录——几次文件操作。八秒是给
/// 慢机器留的余量。**到点就硬杀**：关窗必须有终点，一个停不掉的后台服务把用户的
/// 关窗动作挂在那儿，正是这一轮要修的那个故障的另一副面孔。
const SHUTDOWN_WAIT_MS: u64 = 8_000;
/// 等它退出时每隔多久看一眼。**轮询，不是"睡够 N 毫秒就当它走了"。**
const SHUTDOWN_TICK_MS: u64 = 20;

/**
 * **请这个后台服务收场：stdin 上一行 `shutdown`，然后等它自己退。**
 *
 * ## 为什么是一行字不是一刀
 *
 *  1. **走的是完整收场**（`main.ts` 的 `watchShutdownLine` → 停调度 → 关监听 →
 *     还会话锁 → 停心跳 → 拆运行时 → 删 `daemon.json`）。硬杀得到的是"停止收连接"
 *     之前就断电：锁不还、记录不删，下一次启动读到一份指向死进程的记录。
 *  2. **三个平台同一件事。** Windows 上没有可捕获的 `SIGTERM`，`Child::kill()` 在那儿
 *     是 `TerminateProcess`、在 Unix 上是 `SIGKILL`，两者都不可捕获（`daemon.rs` 的
 *     {@link terminate} 明文记着这笔欠账）。stdin 上的一行字没有这个分叉。
 *  3. **权限判据是天生的**：握着这根管子写端的只有拉起它的那一个。不需要凭据，
 *     也不新增任何攻击面——而 `host.shutdown` 那条路要会话凭证，恰恰是壳最可能
 *     没有的东西（引导凭据被先连上的客户端兑走）。
 *
 * 写完就把写端丢掉：那是**第二重保险**——壳被强制退出（活动监视器、系统 OOM）时
 * 写端随进程消失，宿主在 stdin 上读到 EOF，同样收场（`parent-watchdog.ts` 的
 * `exitWhenParentPipeCloses`）。
 */
fn request_shutdown(child: &mut std::process::Child) -> ShutdownOutcome {
  if let Some(mut pipe) = child.stdin.take() {
    // 写不进去不是失败的理由：最常见的成因是它已经先退了，下面的等待会看到这件事。
    let _ = pipe.write_all(b"shutdown\n");
    let _ = pipe.flush();
    drop(pipe);
  }
  let deadline = std::time::Instant::now() + std::time::Duration::from_millis(SHUTDOWN_WAIT_MS);
  loop {
    match child.try_wait() {
      Ok(Some(_)) => return ShutdownOutcome::Exited,
      Ok(None) => {}
      // 等不了它了（句柄坏了）：再硬杀也没有依据，而这条路上没有第二个人接手。
      Err(_) => return ShutdownOutcome::Lost,
    }
    if std::time::Instant::now() >= deadline {
      let _ = child.kill();
      let _ = child.wait();
      return ShutdownOutcome::Forced;
    }
    std::thread::sleep(std::time::Duration::from_millis(SHUTDOWN_TICK_MS));
  }
}

/// 一次收场的结局。只进日志：Windows 上「退出要几秒」由哪一档构成，要靠它分辨。
#[derive(Debug, PartialEq, Eq)]
enum ShutdownOutcome {
  /// 收到关停行后自己退出。
  Exited,
  /// 等满 {@link SHUTDOWN_WAIT_MS} 仍在，被强制结束。下次启动会多走一轮陈旧判定。
  Forced,
  /// 句柄坏了，等不了。
  Lost,
}

impl ShutdownOutcome {
  fn describe(&self) -> &'static str {
    match self {
      ShutdownOutcome::Exited => "已退出",
      ShutdownOutcome::Forced => "超时未退出，已强制结束",
      ShutdownOutcome::Lost => "状态无法读取",
    }
  }
}

/**
 * 拉不起来时给用户看的那一句。
 *
 * **这一句是壳自己写的，不在那七档里。** 那七档说的是"连不上一个存在的后台服务"，
 * 而这里是"壳试着把它起起来，没起来"——一种它们都没覆盖的处境，因此必须自己措辞，
 * 而不是挑一档最像的去套。措辞守 `control/rules/user-facing-copy.md`：三段式，
 * 最后一段是用户此刻真的执行得了的动作。
 *
 * ## 最后一段为什么不是「在终端里执行 `topos daemon status`」
 *
 * **桌面安装包里没有命令行。** `tauri.conf.json` 的 `externalBin` 只有
 * `binaries/topos-host`（那还是捆绑进来的 Node 本体），`resources` 只有 `sidecar/**/*`，
 * 而 `build-sidecar.mjs` 的 `SIDECAR_PACKAGES` 里一条 `@topos/cli` 都没有。也就是说
 * 一个只装了桌面端的用户打开终端敲 `topos`，拿到的是 `command not found`——
 * 那句话曾经把用户指向一个装不上的命令，正是 `control/rules/user-facing-copy.md` 明禁的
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
后台服务负责执行会话与后台作业，没有它应用无法处理任何任务。\
请退出并重新打开应用。"
  )
}

/**
 * 停一次已经在跑的后台服务，**等它真的停下来**。只在「重新启动后台服务」那条路上用。
 *
 * ## 为什么不是"跑一条 stop 命令"
 *
 * 宿主的入口**没有 `stop` 子命令**——它的收场走 stdin 上的关停行、`SIGTERM` 与
 * `SIGINT`。关停行那条要求握着那根管子的写端，而**走到这条路上的那个后台服务恰恰
 * 不是壳拉起来的**：这一档的成因是端口上已经有一个在跑（另一个版本、或者用户自己
 * 用命令行起的），壳手里没有它的句柄（{@link adopt} 只装自己拉起来的那一个）。
 * 控制面上的 `host.shutdown` 要会话凭证，而**走到这里的那一档恰恰是 `consumed`**
 * ——引导凭据被先连上的客户端兑走了，壳手里同样什么都没有。
 *
 * 剩下的依据只有 `daemon.json` 里那个进程号（{@link EndpointRead::pid}）。
 * 陈旧那一档拿不到它，那是对的：写记录的进程已经没了，本来也没有什么可停的。
 *
 * **够得着的这一档不补第二刀。** 等不到就说等不到，把这一句交给日志与界面。硬杀会中断在途运行，
 * 并在只追加的运行记录里留下一条不完整的条目，而没有任何一处会说。唯一的例外在陈旧档的挂住分支
 * （{@link stop_hung_daemon_after}）：身份核实过、端口关了超过宽限期、且不理 SIGTERM 时才硬杀。
 */
fn stop_daemon(root: &std::path::Path, adopted: Option<&Daemon>) -> Result<(), String> {
  let Some(pid) = read_endpoint(root).pid() else {
    // 挂住的那一个也要停：陈旧档拿不到进程号，可它还握着单实例锁，新的起不来。
    if let Some(pid) = stop_hung_daemon(root, adopted) {
      return Err(format!("进程号 {pid} 在等待时间内没有退出"));
    }
    // 没有够得着的后台服务：这不是失败，"停掉"这件事已经是既成事实。
    return Ok(());
  };
  if !terminate(pid) && !process_alive(pid) {
    // 信号发不出去而它也确实不在了——同样是既成事实。
    return Ok(());
  }
  if gone_within(pid, STOP_TIMEOUT_MS, adopted) {
    Ok(())
  } else {
    Err(format!("进程号 {pid} 在等待时间内没有退出"))
  }
}

/**
 * **结束挂住的后台服务**：进程还在、端口不应答，而且身份核实确实是这个数据根的后台服务
 * （{@link daemon::hung_daemon_pid}）。没有这样一个进程，或者它在时限内退出了，返回 `None`；
 * 停不掉时返回它的进程号。
 *
 * 身份对不上的一律不碰：那是进程号被复用的无关进程，正是端口探测要防的那一种。
 *
 * **正在正常收场的后台服务也会短暂处在这个状态**：宿主收场时先关监听、最后才删端点记录。
 * 所以认出之后先等一段宽限期（{@link HUNG_GRACE_MS}）：进程自己退了、或者记录被删被改了，
 * 都说明它在收场，不碰它；宽限期满仍原样，才终止。Windows 上的终止是 `taskkill /F`，
 * 落在收场半途会打断还锁与心跳终局。
 */
fn stop_hung_daemon(root: &std::path::Path, adopted: Option<&Daemon>) -> Option<u32> {
  stop_hung_daemon_after(root, HUNG_GRACE_MS, adopted)
}

/**
 * **回收壳自己收养着的那一个**：它是壳的直接子进程，结束后不 `wait` 就以僵尸留着，而 `kill -0`
 * 对僵尸照样成功——判「已经没了」之前必须先回收。不是它（进程号对不上、没收养）就什么都不做。
 */
fn reap_adopted(adopted: Option<&Daemon>, pid: u32) {
  let Some(state) = adopted else {
    return;
  };
  let Ok(mut slot) = state.child.lock() else {
    return;
  };
  let exited = slot
    .as_mut()
    .is_some_and(|child| child.id() == pid && matches!(child.try_wait(), Ok(Some(_))));
  if exited {
    *slot = None;
  }
}

/// 等这个进程号空出来；每一跳先回收收养着的那一个（{@link reap_adopted}）。
fn gone_within(pid: u32, timeout_ms: u128, adopted: Option<&Daemon>) -> bool {
  let deadline = std::time::Instant::now() + std::time::Duration::from_millis(timeout_ms as u64);
  loop {
    reap_adopted(adopted, pid);
    if !process_alive(pid) {
      return true;
    }
    if std::time::Instant::now() >= deadline {
      return false;
    }
    std::thread::sleep(std::time::Duration::from_millis(HUNG_GRACE_TICK_MS));
  }
}

/// 认定挂住之前给它自己收场的时间。宿主的收场是几步文件操作，远小于这个数。
const HUNG_GRACE_MS: u64 = 10_000;
const HUNG_GRACE_TICK_MS: u64 = 200;
/// 挂住的那一个收到 SIGTERM 之后，等它自己退出多久再升级为硬杀。
const HUNG_TERM_WAIT_MS: u128 = 5_000;

/// 此刻读到的记录是否指着一个挂住的后台服务（判据全套：记录、进程、端口、身份）。
fn hung_daemon_now(root: &std::path::Path) -> Option<(Option<String>, u32)> {
  let raw = endpoint_raw(root);
  let pid = daemon::hung_daemon_pid(raw.as_deref(), &process_alive, &port_answers, &|pid, entry| {
    daemon::process_identity(pid).is_some_and(|identity| daemon::command_identifies_daemon(&identity, entry))
  })?;
  Some((raw, pid))
}

/**
 * 宽限期满时判定是否**原样**仍在：每一跳都重跑 `probe`（全套判据），与第一次不同就是 `false`——
 * 记录被删改、进程退了、端口又应答了、身份对不上了，都算它自己收场或已不是那一个。
 * 最后一跳就在返回之前，进程号在等待期间被复用也会在这里被认出来。
 */
fn still_hung_after<T: PartialEq>(
  first: &T,
  mut probe: impl FnMut() -> Option<T>,
  grace_ms: u64,
  tick_ms: u64,
) -> bool {
  let deadline = std::time::Instant::now() + std::time::Duration::from_millis(grace_ms);
  loop {
    if probe().as_ref() != Some(first) {
      return false;
    }
    if std::time::Instant::now() >= deadline {
      return true;
    }
    std::thread::sleep(std::time::Duration::from_millis(tick_ms));
  }
}

fn stop_hung_daemon_after(
  root: &std::path::Path,
  grace_ms: u64,
  adopted: Option<&Daemon>,
) -> Option<u32> {
  let first = hung_daemon_now(root)?;
  let pid = first.1;
  if !still_hung_after(&first, || hung_daemon_now(root), grace_ms, HUNG_GRACE_TICK_MS) {
    return None;
  }
  terminate(pid);
  // 卡在收场半途的宿主不再理会 SIGTERM：等一小会儿仍在，就升级为硬杀（`daemon::force_terminate`）。
  // 硬杀之前再核实一次身份：等待期间进程号若已被复用，不能落到别的进程头上。
  if !gone_within(pid, HUNG_TERM_WAIT_MS, adopted) {
    let entry = daemon::endpoint_launcher(first.0.as_deref()).map(|launcher| launcher.entry);
    let still_ours = daemon::process_identity(pid)
      .is_some_and(|identity| daemon::command_identifies_daemon(&identity, entry.as_deref()));
    if still_ours {
      daemon::force_terminate(pid);
    }
  }
  (!gone_within(pid, STOP_TIMEOUT_MS, adopted)).then_some(pid)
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
  let client = daemon::loopback_client();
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
  background_notifications::start(app);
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
  log_line(app, &format!("[启动] 端点记录：{}", endpoint_kind(&read)));
  if matches!(read, EndpointRead::Missing | EndpointRead::Stale { .. }) {
    // 正在退出：不停别人、不拉起（诊断第 5 条那条重拉链的最后一环）。
    if app.try_state::<Daemon>().is_some_and(|state| state.quit.is_closed()) {
      return Err(read_side_denial(Failure::Missing));
    }
    let adopted = app.try_state::<Daemon>();
    if let Some(pid) = stop_hung_daemon(&root, adopted.as_ref().map(|state| state.inner())) {
      log_line(app, &format!("[后台服务] 进程 {pid} 没有应答，也未能在时限内结束；仍尝试启动"));
    }
    log_line(app, "[后台服务] 未在运行，正在启动");
    // 拉起那一步已经判过一次了，**不再读一次**：Windows 上每读一次都要起一次 `tasklist`（S2）。
    read = match launch_daemon(app, &root) {
      Ok(one) => one,
      Err(text) => {
        return Err(Denial {
          failure: Failure::Missing,
          message: text,
        })
      }
    };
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
 * 曾有一版让壳退出后后台服务继续存活，而 `connect_once` 只问一句"够不够得着"，
 * 够得着就复用——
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
 * 必须迁移。判错成"不是同一份"会停掉一个正在跑后台作业的服务，所以其余无法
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
  match launch_daemon(app, root) {
    Ok(one) => one,
    Err(text) => {
      log_line(app, &format!("[后台服务] 已停止另一个版本，但本版本未能启动：{text}"));
      read_endpoint(root)
    }
  }
}

/// 端点记录读成了哪一档。**只给档名**：`Live` 里带着引导凭据，整份 `Debug` 不许进日志。
fn endpoint_kind(read: &EndpointRead) -> &'static str {
  match read {
    EndpointRead::Missing => "没有记录",
    EndpointRead::Malformed => "无法识别",
    EndpointRead::Stale { .. } => "陈旧",
    EndpointRead::Consumed { .. } => "凭据已被取走",
    EndpointRead::Live { .. } => "可连接",
  }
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
  let Some(state) = app.try_state::<Daemon>() else {
    return;
  };
  let handle = app.clone();
  reconnect_with(&state, move || {
    std::thread::spawn(move || connect_and_report(handle));
  });
}

/// 起一轮连接，除非正在退出。返回是否起了。
fn reconnect_with(state: &Daemon, spawn: impl FnOnce()) -> bool {
  if state.quit.is_closed() {
    return false;
  }
  spawn();
  true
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
  if state.quit.is_closed() || state.connecting.swap(true, Ordering::SeqCst) {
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
        // 正在退出时连不上是预期之内的：窗口已隐藏，不派通报、不弹对话框。
        if state.quit.is_closed() {
          break;
        }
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
          if let Err(text) = stop_daemon(&root, Some(state.inner())) {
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
  let stamped = log_stamp::stamp_line(line, log_stamp::shell_elapsed(), SystemTime::now());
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
/// 一步，壳这边先把事实交出去，不为了迁就它而把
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
 * 壳收场：**丢掉会话凭证，并把自己拉起来的那个后台服务停掉。**
 *
 * ## 为什么明确退出就要停它
 *
 * 上一轮这里对后台服务什么都不做，配的是"关掉应用之后后台作业继续跑"那条产品决定。
 * 那条决定连同另外两处设计（宿主自认是根、关停行没有对端）合起来的后果是：**没有
 * 任何普通用户够得着的动作能停掉后台服务**——新版本发布后旧桌面端卸不掉、清不干净，
 * 旧进程占着可执行文件与单实例端口。现在后台运行保留壳本身，明确退出仍能走到这里。
 *
 * ## 只停自己拉起来的那一个
 *
 * 判据是**谁起的它**，不是一个配置项——这比给用户一个开关好，它不要求用户理解这件事。
 * 一个跑过 `topos daemon start` 的用户再打开桌面端时，壳发现端口已被占用、连上去用，
 * **它没有拉起过任何东西、手里没有句柄**，于是关窗时什么都不带走：那个常驻服务是他
 * 明确要的。这条判据不需要额外的代码，`state.child` 空着就是它。
 *
 * ## 幂等
 *
 * 两个 Tauri 回调各调一次（关窗与 `RunEvent::Exit`）。句柄是 `take()` 走的，
 * 第二次进来手里已经空了——而 `Child::wait` 被调第二次会得到一个 `ECHILD`。
 *
 * 它收 `&Daemon` 而不是 `AppHandle`，是为了**测得到**：跨进程那条用例里，"壳的替身"
 * 走的就是 `adopt` → `shutdown` 这一对真代码。收 `AppHandle` 的话这条路在单测里
 * 造不出来，而它恰恰是最需要被守住的那一条。
 */
fn shutdown(state: &Daemon) -> Option<ShutdownOutcome> {
  if let Ok(mut slot) = state.session.lock() {
    *slot = None;
  };
  let taken = state.child.lock().ok().and_then(|mut slot| slot.take());
  // 没拉起过就没有句柄，也就没有可以拿来停它的材料。
  let mut child = taken?;
  Some(request_shutdown(&mut child))
}

/// 从 `AppHandle` 上取到状态再收场，并把结局与用时记进日志。
///
/// 退出流程里它跑在收尾线程上（{@link ShellQuit}）；`RunEvent::Exit` 那一次走到时句柄
/// 已经被取走，当场返回。
fn shutdown_from(app: &AppHandle) {
  let Some(state) = app.try_state::<Daemon>() else {
    return;
  };
  let started = Instant::now();
  if let Some(outcome) = shutdown(&state) {
    log_line(
      app,
      &format!(
        "[退出] 后台服务{}，用时 {} ms",
        outcome.describe(),
        started.elapsed().as_millis()
      ),
    );
  }
}

/**
 * 退出流程在 Tauri 上的那几样动作（编排与判定在 `quit.rs`，那里有用例）。
 *
 * 收尾线程拿着它：隐藏在 UI 线程上当场做，`shutdown_daemon` 在收尾线程上等后台服务。
 */
struct ShellQuit(AppHandle);

impl QuitHost for ShellQuit {
  fn gate(&self) -> &QuitGate {
    &self.0.state::<Daemon>().inner().quit
  }

  fn hide_windows(&self) {
    for (_, window) in self.0.webview_windows() {
      let _ = window.hide();
    }
    log_line(&self.0, "[退出] 窗口已隐藏，等待后台服务收场");
  }

  fn shutdown_daemon(&self) {
    shutdown_from(&self.0);
  }

  fn exit(&self) {
    log_line(&self.0, "[退出] 收尾结束，壳退出");
    self.0.exit(0);
  }

  fn reopen(&self) {
    reopen_in_place(&self.0);
  }
}

/**
 * **退出：先隐藏所有窗口，再在收尾线程上请后台服务收场，最后退出。**
 *
 * 关窗退出、托盘「退出」与 Windows 自绘关闭钮（`plugin:window|close` 触发同一个
 * `CloseRequested`）都走这里。从前那两处是在 UI 线程上同步等后台服务（最多 8 s）之后才
 * `exit`：窗口一直显示，用户先看到一整屏「连接中断」，Windows 上还会被标成「未响应」。
 * 8 s 超时后强制结束那一手原样保留，只是挪到了收尾线程上（{@link request_shutdown}）。
 */
fn quit_app(app: &AppHandle) {
  lifecycle::request_exit(app.clone(), false);
}

fn begin_verified_quit(app: &AppHandle) {
  log_line(app, "[退出] 收到退出请求");
  quit::begin_quit(ShellQuit(app.clone()), |job| {
    std::thread::spawn(job);
  });
}

/**
 * **收尾期间有人要求打开（用户裁决 2026-10-30）：后台服务退干净之后，在本进程里重新走一遍启动。**
 *
 * 不用 `AppHandle::restart` 重新起一个进程，理由写在 change 的 design：它沿用原进程的命令行
 * （开机自启带的 `--background` 会让新进程藏着窗口起来）、要重新冷启动 WebView，且新进程能否
 * 起来取决于单实例锁在旧进程里释放的先后。这里不退出进程，只把「启动」重走一遍：页面重载
 * （等于一次干净的首屏，连启动遮罩在内）、窗口拉回来、重新连接——连接时后台服务已经退了，
 * 读不到记录，于是按需拉起一个新的。
 */
fn reopen_in_place(app: &AppHandle) {
  log_line(app, "[退出] 收尾期间收到打开请求，重新打开");
  if let Some(state) = app.try_state::<Daemon>() {
    // 与进程刚起来时一样：首次失败仍弹一次对话框，版本核对也按新的一轮重做。
    state.announced.store(false, Ordering::SeqCst);
    state.version_checked.store(false, Ordering::SeqCst);
  }
  for (_, window) in app.webview_windows() {
    let _ = window.reload();
  }
  reveal_main_window(app);
  reconnect(app);
}

/**
 * 把主窗口拉回可见区域。**取不到位置、尺寸或显示器清单时一步都不挪**——那几样缺一个，
 * 判据就成了猜，而猜错的结果是把一个本来好好的窗口送到别处。
 */
fn rescue_main_window(app: &AppHandle, min_visible: (i32, i32)) {
  let Some(window) = app.get_webview_window("main") else {
    return;
  };
  let minimized = window.is_minimized().ok();
  let (Ok(position), Ok(size), Ok(monitors)) =
    (window.outer_position(), window.outer_size(), window.available_monitors())
  else {
    return;
  };
  let screens: Vec<window_rescue::Rect> = monitors
    .iter()
    .map(|one| window_rescue::Rect {
      x: one.position().x,
      y: one.position().y,
      width: one.size().width as i32,
      height: one.size().height as i32,
    })
    .collect();
  let current = window_rescue::Rect {
    x: position.x,
    y: position.y,
    width: size.width as i32,
    height: size.height as i32,
  };
  if let Some((x, y)) =
    window_rescue::restored_rescue_target(current, minimized, &screens, min_visible)
  {
    let _ = window.set_position(tauri::PhysicalPosition::new(x, y));
  }
}

#[derive(Debug, PartialEq, Eq)]
enum CloseBehavior {
  Hide,
  Exit,
}

/**
 * 关窗时隐藏还是退出。
 *
 * **没有托盘就不许隐藏**，哪怕用户开着后台运行。托盘菜单里那条「退出梅莉」是
 * 应用内**唯一**的退出入口：关窗即隐藏、又没有托盘图标，用户就再也没有办法把这个
 * 进程停下来——单实例回调只解决"回得来吗"，不解决"出得去吗"。
 *
 * 这一档确实牺牲了"关掉窗口后任务继续跑"，但那是一个**装不上托盘的机器上本来就
 * 残缺的承诺**；相比之下"退不掉的应用"更坏。托盘装不上时壳会往 stderr 记一行。
 */
fn close_behavior(background_enabled: bool, tray_installed: bool) -> CloseBehavior {
  if background_enabled && tray_installed {
    CloseBehavior::Hide
  } else {
    CloseBehavior::Exit
  }
}

/**
 * 有人要求把窗口拉回来（再次双击、托盘「打开」、Dock 图标）。**正在退出时只记下来**，
 * 收尾结束后重新打开（{@link reopen_in_place}）——此刻把窗口拉回来，用户看到的是一个
 * 连接正在断开的界面，而页面一重连就会撞上门闩。
 */
fn show_main_window(app: AppHandle) {
  let deferred = app
    .try_state::<Daemon>()
    .is_some_and(|state| state.quit.request_open() == OpenRequest::Deferred);
  if deferred {
    log_line(&app, "[退出] 收尾期间收到打开请求，收尾结束后重新打开");
    return;
  }
  reveal_main_window(&app);
}

/// 把窗口拉回用户面前。三步缺一不可——`unminimize` 管"缩在任务栏里"，`show` 管"被隐藏了"，
/// `set_focus` 管"在别的窗口后面"。
fn reveal_main_window(app: &AppHandle) {
  if let Some(window) = app.get_webview_window("main") {
    let _ = window.unminimize();
    let _ = window.show();
    let _ = window.set_focus();
  }
}

fn install_tray(app: &mut tauri::App) -> tauri::Result<()> {
  let summary = MenuItem::with_id(app, "summary", "任务摘要", true, None::<&str>)?;
  let open = MenuItem::with_id(app, "open", "打开梅莉", true, None::<&str>)?;
  let quit = MenuItem::with_id(app, "quit", "退出梅莉", true, None::<&str>)?;
  let update = MenuItem::with_id(app, "update", "检查更新…", true, None::<&str>)?;
  let menu = Menu::with_items(app, &[&summary, &open, &update, &quit])?;
  let mut tray = TrayIconBuilder::with_id("main").menu(&menu).tooltip("梅莉");
  let theme = app.get_webview_window("main").and_then(|window| window.theme().ok()).unwrap_or(tauri::Theme::Light);
  tray = tray.icon(tray_icon::image(theme)).icon_as_template(cfg!(target_os = "macos"));
  tray
    .on_menu_event(|app, event| match event.id().as_ref() {
      "summary" => { if let Err(error) = summary_window::open(app) { eprintln!("摘要窗口未能打开：{error}"); } },
      "open" => show_main_window(app.clone()),
      "update" => { show_main_window(app.clone()); online_update::menu_check(app.clone()); },
      "quit" => quit_app(app),
      _ => {}
    })
    .build(app)?;
  Ok(())
}

/*
 * macOS 窗口建成后显式安装原生材质，结果保存在 NativeMaterialStatus；
 * Windows 与 Linux 不申请材质、窗口不透明（判定见 sidebar_material_for；Windows 的 DWM / Acrylic
 * 实现留在 native-material-windows.rs 作回退路径，topos-windows-solid-sidebar）。
 * 主题偏好由 set_window_theme 镜像到原生窗口；网页侧栏仅在壳报告材质能力后绘制
 * 透明渐变。若材质能力缺席，网页使用原有实色侧栏。
 *
 * macos-private-api 仍是浏览器侧 requestFullscreen() 所需，不能随着材质配置删除；
 * 该裁决及原先撤销材质的失败路径见 topos-desktop-client 的设计记录。
 */

pub fn run() {
  log_stamp::mark_shell_started();
  tauri::Builder::default()
    /*
     * **单实例必须第一个注册**（插件自己的要求）：它要在其余初始化之前判断这台机器上
     * 是不是已经有一个自己在跑。
     *
     * 回调发生在**已经存在的那个实例**里，参数是新进程带来的命令行。这里不解析参数，
     * 只做一件事：把窗口拉回用户面前（{@link reveal_main_window}）。只调 `set_focus` 的话，
     * 一个最小化的窗口在 Windows 上不会自己弹出来。
     *
     * **正在退出时这一次启动不能立即生效**：旧进程正在等后台服务收场，新进程被单实例插件
     * 转给了它。经 {@link show_main_window} 过门闩——记下来，收尾结束后重新打开。
     */
    .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
      show_main_window(app.clone());
    }))
    .plugin(tauri_plugin_dialog::init())
    .plugin(tauri_plugin_autostart::init(
      MacosLauncher::LaunchAgent,
      Some(vec!["--background"]),
    ))
    // 窗口在后台时把「等你批准」「任务完成」这类事告诉用户；策略在界面那一侧。
    .plugin(tauri_plugin_notification::init())
    .plugin(tauri_plugin_updater::Builder::new().build())
    .manage(Daemon::default())
    .manage(online_update::OnlineUpdate::default())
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
    .plugin(shortcuts::plugin())
    .invoke_handler(tauri::generate_handler![
      desktop_content_window_create,
      desktop_summary_ready,
      desktop_safe_restart,
      desktop_content_window_reveal,
      desktop_content_window_discard,
      desktop_content_window_target,
      desktop_content_window_show,
      desktop_window_identity_read,
      desktop_window_identity_remember,
      desktop_dock_state,
      desktop_dock_select,
      desktop_native_ports,
      desktop_focus_guard_state,
      read_json_file,
      save_text_file,
      open_directory,
      configure_status_window,
      status_window_displays,
      open_task_window,
      pick_path,
      pick_file,
      pick_upload_files,
      check_update,
      desktop_update,
      host_port,
      mint_ticket,
      open_external,
      desktop_system_state,
      set_autostart,
      set_keep_awake,
      set_background_enabled,
      request_notification_permission,
      set_window_shortcut,
      toggle_fullscreen,
      native_material_status,
      set_window_theme
    ])
    .setup(|app| {
      std::env::set_var("TOPOS_DESKTOP_VERSION", app.package_info().version.to_string());
      if let Ok(directory) = app.path().download_dir() {
        std::env::set_var("TOPOS_DOWNLOAD_DIRECTORY", directory);
      }
      online_update::start(app.handle().clone());
      let _ = INVOKE_ALLOWLIST;
      log_line(app.handle(), "[启动] 壳开始装配窗口");
      #[cfg(target_os = "windows")]
      windows_notifications::initialize(app.handle());
      // 必须先于其后的材质、任务栏图标、窗口拉回：它们都要拿 `main` 窗口（日志行不依赖窗口）。
      create_main_window(app)?;
      shortcuts::initialize(app.handle());
      let available = install_native_material(app);
      app.manage(NativeMaterialStatus(available));
      #[cfg(target_os = "windows")]
      if let Some(window) = app.get_webview_window("main") {
        let theme = window.theme().unwrap_or(tauri::Theme::Light);
        taskbar_icon::install(&window, theme)?;
      }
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
      /*
       * **托盘装不上不该让应用起不来。**
       *
       * 这里从前是 `install_tray(app)?`。而 `TrayIconBuilder::build` 在运行时缺少
       * libayatana / libappindicator 的 Linux 桌面上会失败——`linux-x64` 是已发布目标
       * （`invoke-allowlist.ts` 的 `PACKAGES`）。那一个 `?` 把「这台机器上没有系统托盘」
       * 变成了「这个应用压根启动不了」，而托盘从来不是启动的必要条件。
       *
       * 没有托盘时后台运行仍然成立：关窗仍按用户的偏好隐藏，用户再点一次图标由
       * 单实例插件把窗口拉回来（本文件顶上那段回调）——那条路不经过托盘。
       */
      match install_tray(app) {
        Ok(()) => app.state::<Daemon>().tray_installed.store(true, Ordering::SeqCst),
        Err(error) => {
          eprintln!("[topos-desktop] 系统托盘不可用，应用继续运行：{error}");
        }
      }
      /*
       * **上次关掉时窗口在屏幕外，这次就得先把它拉回来。**
       *
       * 窗口位置由系统记着，而显示器会变：外接屏拔掉、分辨率调小、把窗口推到右侧
       * 屏幕之外再关掉——下次起来时那三颗自绘窗控就在可视区之外，够不着。
       */
      rescue_main_window(&handle, window_rescue::STARTUP_MIN_VISIBLE);
      if std::env::args().any(|arg| arg == "--background") {
        if let Some(window) = app.get_webview_window("main") {
          let _ = window.hide();
        }
      }
      Ok(())
    })
    .on_window_event(|window, event| {
      if matches!(event, WindowEvent::Destroyed) { window_lifecycle::forget(window.label()); content_placement::forget(window.label()); }
      if window.label() == "desktop-summary" {
        if let WindowEvent::CloseRequested { api, .. } = event { api.prevent_close(); let _ = window.hide(); }
        if matches!(event, WindowEvent::Focused(false)) { let _ = window.hide(); }
      }
      if window.label().starts_with("content-") {
        if matches!(event, WindowEvent::Moved(_) | WindowEvent::Resized(_)) { content_placement::changed(window.app_handle().clone(), window.label().to_string()); }
        if matches!(event, WindowEvent::CloseRequested { .. }) { content_placement::changed(window.app_handle().clone(), window.label().to_string()); }
        if let WindowEvent::CloseRequested { api, .. } = event { api.prevent_close(); let _ = window.hide(); }
      }
      if window.label() != "main" {
        return;
      }
      if let WindowEvent::ThemeChanged(theme) = event {
        if window.label() == "main" {
          tray_icon::apply(window.app_handle(), *theme);
        }
      }
      #[cfg(target_os = "windows")]
      taskbar_icon::handle_window_event(window, event);
      if matches!(event, WindowEvent::Moved(_)) {
        /*
         * **只在完全看不见时才管**（阈值就是这么定的）：用户自己把窗口拖到只剩一条边
         * 是他的自由，拖动途中把他弹回来只会让人以为窗口坏了。这一档接的是显示器
         */
        rescue_main_window(window.app_handle(), window_rescue::MOVED_MIN_VISIBLE);
      }
      if let WindowEvent::CloseRequested { api, .. } = event {
        /*
         * 未开启后台运行时，关窗口就是退出；开启后只隐藏。
         *
         * macOS 默认不是这样：窗口销毁而进程留着，用户从 Dock 再点一次会**激活这个
         * 已经空掉的进程**而不是起一个新的，界面上就是一句「未连接」，且怎么点都不会好。
         *
         * 隐藏时壳与宿主都继续活着；退出时给宿主发一行关停指令，让对面完整收场。
         * 两条路的判据由 `background_enabled` 明确记录。
         */
        let state = window.app_handle().try_state::<Daemon>();
        let background_enabled = state
          .as_ref()
          .is_some_and(|one| one.background_enabled.load(Ordering::SeqCst));
        let tray_installed = state
          .as_ref()
          .is_some_and(|one| one.tray_installed.load(Ordering::SeqCst));
        match close_behavior(background_enabled, tray_installed) {
          CloseBehavior::Hide => {
            api.prevent_close();
            let _ = window.hide();
          }
          CloseBehavior::Exit => {
            // 拦下这次关闭：窗口由退出流程隐藏（收尾期间有人要求打开时还要把它拉回来），
            // 不让它在这里被销毁——最后一扇窗销毁会触发一次同步的退出。
            api.prevent_close();
            quit_app(window.app_handle());
          }
        }
      }
    })
    .build(tauri::generate_context!())
    .expect("error while building topos-desktop")
    .run(|app, event| {
      match event {
        RunEvent::ExitRequested { api, .. } => {
          let exiting = app.try_state::<Daemon>().is_some_and(|state| state.quit.is_closed());
          if !exiting {
            api.prevent_exit();
            quit_app(app);
          }
        }
        RunEvent::Exit => {
          /*
           * 进程级退出（macOS 的 Cmd+Q、退出流程最后那次 `exit`）：门闩永久关上。
           *
           * 退出流程走到这里时句柄早已被收尾线程取走，`shutdown_from` 当场返回。Cmd+Q 这一路
           * 仍在这里同步等后台服务：走到 `Exit` 时窗口已被 Tauri 拆掉，事件循环也只剩这最后
           * 一次回调，等在这里与「等完再退出」是一回事；挪到别的线程反而会让进程先退、
           * 关停行发不出去（理由见 change 的 design）。
           */
          if let Some(state) = app.try_state::<Daemon>() {
            state.quit.seal();
          }
          shutdown_from(app);
        }
        #[cfg(target_os = "macos")]
        RunEvent::Reopen { .. } => show_main_window(app.clone()),
        _ => {}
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

  fn launched_stand_in() -> std::process::Child {
    Command::new("sleep")
      .arg("30")
      .stdin(Stdio::piped())
      .stdout(Stdio::null())
      .stderr(Stdio::null())
      .spawn()
      .expect("起不来 sleep")
  }

  /// 超时时丢掉句柄会关上 stdin 的写端，宿主读到 EOF 就要收场，而它只是起得慢。
  #[test]
  fn 等超时时还在运行的后台服务留住句柄() {
    let state = Daemon::default();

    keep_if_running(&state, launched_stand_in());

    let mut slot = state.child.lock().expect("拿状态锁");
    let mut kept = slot.take().expect("句柄应当留住");
    assert!(kept.stdin.is_some(), "stdin 写端不许被关掉");
    let _ = kept.kill();
    let _ = kept.wait();
  }

  #[test]
  fn 已经退出的后台服务不留句柄() {
    let state = Daemon::default();
    let mut child = launched_stand_in();
    child.kill().expect("结束替身");
    child.wait().expect("收尸");

    keep_if_running(&state, child);

    assert!(state.child.lock().expect("拿状态锁").is_none());
  }

  /**
   * **旧数据根里那份记录的进程号被无关进程复用了：读出来必须是陈旧。**
   *
   * 进程号取测试进程自己——一个真实活着、但不是后台服务的进程；端口取 1 号，回环上
   * 没有服务在听。读成够得着的话，`connect_once` 不会去拉起后台服务，界面一直停在载入。
   */
  #[test]
  fn 进程号被复用的旧记录读出来是陈旧() {
    let root = std::env::temp_dir().join(format!("topos-reused-pid-{}", std::process::id()));
    std::fs::create_dir_all(&root).expect("建临时数据根");
    let record = format!(
      r#"{{"v":2,"address":"127.0.0.1","pid":{},"port":1,"bootstrap":"{}"}}"#,
      std::process::id(),
      "0123456789abcdef".repeat(4)
    );
    std::fs::write(root.join(daemon::ENDPOINT_FILENAME), record).expect("写记录");

    let read = read_endpoint(&root);
    let _ = std::fs::remove_dir_all(&root);

    assert_eq!(read, EndpointRead::Stale { port: 1 });
  }

  /// 一份记录指着 `pid`、端口没人听的数据根。
  #[cfg(unix)]
  fn root_recording(tag: &str, pid: u32) -> std::path::PathBuf {
    let root = std::env::temp_dir().join(format!("topos-hung-{tag}-{}", std::process::id()));
    std::fs::create_dir_all(&root).expect("建临时数据根");
    let record = format!(r#"{{"v":2,"address":"127.0.0.1","pid":{pid},"port":1}}"#);
    std::fs::write(root.join(daemon::ENDPOINT_FILENAME), record).expect("写记录");
    root
  }

  /**
   * 起一个**不是本进程子进程**的进程（双重 fork），返回它的进程号。
   *
   * 真实的后台服务脱离了壳；直接子进程被终止后会以僵尸留着，`kill -0` 在回收之前一直判它活着。
   */
  #[cfg(unix)]
  fn orphan(script: &str, name: &str) -> u32 {
    let out = Command::new("sh")
      .args(["-c", &format!("sh -c '{script}' {name} >/dev/null 2>&1 & echo $!")])
      .output()
      .expect("起孤儿进程");
    let pid: u32 = String::from_utf8_lossy(&out.stdout).trim().parse().expect("读进程号");
    // 等它 exec 完、命令行读得出名字再交出去：否则身份核实可能读到 `(sh)`，高负载下用例会抖。
    let _ = daemon::tests::identity_when(pid, |identity| identity.contains(name));
    pid
  }

  /**
   * **挂住的后台服务被结束，进程号被复用的无关进程原样活着。**
   *
   * 替身的命令行里带着宿主的名字（`sh -c … topos-host-standin`，`; :` 防止 sh 把自己换成 sleep），
   * 无关进程的命令行里没有。两份记录都指向没人听的 1 号端口。
   */
  #[cfg(unix)]
  #[test]
  fn 挂住的后台服务被结束_无关进程不被碰() {
    let standin = orphan("sleep 60; :", "topos-host-standin");
    let stranger = orphan("sleep 60; :", "unrelated-standin");
    let hung = root_recording("ours", standin);
    let reused = root_recording("theirs", stranger);

    let left_over = stop_hung_daemon_after(&hung, 300, None);
    let untouched = stop_hung_daemon_after(&reused, 300, None);
    let standin_gone = !process_alive(standin);
    let stranger_alive = process_alive(stranger);
    terminate(stranger);
    let _ = std::fs::remove_dir_all(&hung);
    let _ = std::fs::remove_dir_all(&reused);

    assert_eq!(left_over, None);
    assert!(standin_gone, "挂住的后台服务应当被结束");
    assert_eq!(untouched, None);
    assert!(stranger_alive, "进程号被复用的无关进程不许被终止");
  }

  /**
   * **卡在收场半途、不理 SIGTERM 的挂住服务，升级为硬杀也要结束掉。**
   *
   * 宿主收场一开始就置上 `stopping`，此后的 SIGTERM 不再起作用；挂在那里的它还握着单实例锁。
   * 替身用 `trap '' TERM` 忽略 SIGTERM。
   */
  #[cfg(unix)]
  #[test]
  fn 不理_sigterm_的挂住服务升级硬杀后被结束() {
    let stubborn = orphan("trap \"\" TERM; sleep 60; :", "topos-host-standin");
    let root = root_recording("stubborn", stubborn);

    let left_over = stop_hung_daemon_after(&root, 300, None);
    let gone = !process_alive(stubborn);
    if !gone {
      let _ = Command::new("kill").args(["-KILL", &stubborn.to_string()]).status();
    }
    let _ = std::fs::remove_dir_all(&root);

    assert_eq!(left_over, None);
    assert!(gone, "不理 SIGTERM 的挂住服务应当被硬杀结束");
  }

  /**
   * **正在正常收场的后台服务不被终止。**
   *
   * 宿主收场先关监听、最后删记录：那一刻它满足「进程在、端口不应答、身份对得上」。替身在
   * 宽限期内删掉记录（之后仍活着，便于断言它没被杀），必须原样放过。
   */
  #[cfg(unix)]
  #[test]
  fn 宽限期内删掉记录的后台服务视为正在收场_不被终止() {
    let root = std::env::temp_dir().join(format!("topos-hung-closing-{}", std::process::id()));
    std::fs::create_dir_all(&root).expect("建临时数据根");
    let record = root.join(daemon::ENDPOINT_FILENAME);
    let closing = orphan(
      &format!("sleep 0.5; rm -f {}; sleep 60; :", record.display()),
      "topos-host-standin",
    );
    std::fs::write(&record, format!(r#"{{"v":2,"address":"127.0.0.1","pid":{closing},"port":1}}"#))
      .expect("写记录");

    let left_over = stop_hung_daemon_after(&root, 5_000, None);
    let alive = process_alive(closing);
    terminate(closing);
    let _ = std::fs::remove_dir_all(&root);

    assert_eq!(left_over, None);
    assert!(alive, "正在收场的后台服务不许被终止");
  }

  /// 宽限期里任何一跳的判定变了（端口又应答、身份变了……`probe` 返回别的或 `None`）都放过；原样到期才算挂住。
  #[test]
  fn 宽限期内判定一变就放过_原样到期才算挂住() {
    let mut calls = 0;
    let recovers = still_hung_after(
      &7,
      || {
        calls += 1;
        (calls < 3).then_some(7)
      },
      5_000,
      1,
    );
    let mut swapped = 0;
    let reused = still_hung_after(
      &7,
      || {
        swapped += 1;
        Some(if swapped < 3 { 7 } else { 8 })
      },
      5_000,
      1,
    );
    let persistent = still_hung_after(&7, || Some(7), 30, 1);

    assert!(!recovers, "判定变成「不算挂住」就该放过");
    assert!(!reused, "判定指向了另一个进程就该放过");
    assert!(persistent, "原样到期才算挂住");
  }

  /// 「重新启动后台服务」走的是 `stop_daemon`：挂住的那一个同样要停掉。
  #[cfg(unix)]
  #[test]
  fn 重新启动时停掉挂住的后台服务() {
    let standin = orphan("sleep 60; :", "topos-host-standin");
    let root = root_recording("restart", standin);

    let stopped = stop_daemon(&root, None);
    let gone = !process_alive(standin);
    if !gone {
      terminate(standin);
    }
    let _ = std::fs::remove_dir_all(&root);

    assert_eq!(stopped, Ok(()));
    assert!(gone, "挂住的后台服务应当被停掉");
  }

  /**
   * **壳自己拉起、收养着的那一个挂住了：结束后要回收，不能被僵尸拖住。**
   *
   * 被收养的后台服务是壳的直接子进程；结束之后若不 `wait`，它会以僵尸留着，而 `kill -0` 对
   * 僵尸照样成功——壳会白等满时限，报「未能结束」。孤儿替身绕开了这一种，这里用直接子进程。
   */
  #[cfg(unix)]
  #[test]
  fn 收养着的挂住服务被结束后回收_不被僵尸拖住() {
    let child = Command::new("sh")
      .args(["-c", "sleep 60; :", "topos-host-standin"])
      .spawn()
      .expect("起直接子进程替身");
    let pid = child.id();
    let _ = daemon::tests::identity_when(pid, |identity| identity.contains("topos-host-standin"));
    let state = Daemon::default();
    adopt(&state, child);
    let root = root_recording("adopted", pid);

    let started = std::time::Instant::now();
    let left_over = stop_hung_daemon_after(&root, 300, Some(&state));
    let elapsed = started.elapsed();
    let reaped = state.child.lock().map(|slot| slot.is_none()).unwrap_or(false);
    if !reaped {
      if let Ok(mut slot) = state.child.lock() {
        if let Some(mut child) = slot.take() {
          let _ = child.kill();
          let _ = child.wait();
        }
      }
    }
    let _ = std::fs::remove_dir_all(&root);

    assert_eq!(left_over, None);
    assert!(reaped, "结束之后应当回收收养着的子进程");
    assert!(elapsed < std::time::Duration::from_secs(5), "不该被僵尸拖到时限：{elapsed:?}");
  }

  /// `connect_once` 要 `AppHandle`，单测造不出来；钉住它在拉起之前先结束挂住的那一个。
  #[test]
  fn 连接时先结束挂住的后台服务再拉起() {
    let source = include_str!("lib.rs");
    let body = &source[source.find("fn connect_once(").expect("找得到 connect_once")..];
    let body = &body[..body.find("\n}\n").expect("找得到函数尾")];

    let stop = body.find("stop_hung_daemon(&root, ").expect("连接时会结束挂住的后台服务");
    let launch = body.find("launch_daemon(app, &root)").expect("连接时会拉起后台服务");
    assert!(stop < launch);
  }

  #[test]
  fn 日志到顶才轮转() {
    assert!(!should_rotate(0));
    assert!(!should_rotate(LOG_MAX_BYTES - 1));
    assert!(should_rotate(LOG_MAX_BYTES));
  }

  #[test]
  fn 启用后台运行后关窗隐藏_关闭时关窗退出() {
    assert_eq!(close_behavior(true, true), CloseBehavior::Hide);
    assert_eq!(close_behavior(false, true), CloseBehavior::Exit);
  }

  /**
   * **没有托盘时不许隐藏。**
   *
   * 托盘菜单是应用内唯一的退出入口。隐藏 + 没有托盘 = 用户再也停不掉这个进程，
   * 只能去 `kill`——而托盘在缺 libayatana / libappindicator 的 Linux 上装不上，
   * 那是一个已发布目标。
   */
  #[test]
  fn 装不上托盘时关窗一律退出() {
    assert_eq!(close_behavior(true, false), CloseBehavior::Exit);
    assert_eq!(close_behavior(false, false), CloseBehavior::Exit);
  }

  #[test]
  fn 未取得设备唤醒锁时不能进入后台运行() {
    assert!(background_activation_allowed(false).is_err());
    assert!(background_activation_allowed(true).is_ok());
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

  /**
   * **侧栏材质只在 macOS 申请**（topos-windows-solid-sidebar，用户 2026-10-30 裁决）。
   * Windows 判为实色时壳不调任何材质 API，能力位报 false，网页走实色档与标题栏同底。
   */
  #[test]
  fn windows_侧栏用实色不申请原生材质() {
    assert_eq!(sidebar_material_for("windows"), SidebarMaterial::Solid);
  }

  #[test]
  fn macos_侧栏保留原生材质() {
    assert_eq!(sidebar_material_for("macos"), SidebarMaterial::Native);
  }

  #[test]
  fn linux_侧栏用实色() {
    assert_eq!(sidebar_material_for("linux"), SidebarMaterial::Solid);
  }

  /**
   * **判为原生材质时，壳建窗不覆盖配置里的底色**（评审修订）。`background_color` 同时作用于窗口层与 WebView 层，
   * 不透明色会盖住系统材质；回退 Windows 材质时只该改判定与窗口配置两处，不该还要记得改建窗这一格。
   * 判为实色时才按外观偏好取不透明底，且偏好只在那时才去读。
   */
  #[test]
  fn 判为原生材质时建窗不覆盖底色_判为实色时取不透明偏好底() {
    use tauri::window::Color;
    let dark = Color(0, 0, 0, 0xFF);
    let native = main_window_background(SidebarMaterial::Native, || panic!("原生材质不该读外观偏好"));
    let solid = main_window_background(SidebarMaterial::Solid, || dark);
    assert_eq!((native, solid), (None, Some(dark)));
  }

  #[test]
  fn windows_上的_node_带_exe_后缀() {
    assert_eq!(bundled_node_name(true), "topos-host.exe");
    assert_eq!(bundled_node_name(false), "topos-host");
  }

  #[test]
  fn 开发版优先使用未被_tauri_复制污染的插件目录() {
    let root = std::env::temp_dir().join(format!(
      "topos-plugin-catalog-{}-{}",
      std::process::id(),
      std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .expect("系统时间早于 Unix 纪元")
        .as_nanos()
    ));
    let source = root.join("source");
    let packaged = root.join("packaged");
    std::fs::create_dir_all(&source).expect("建不了源目录");
    std::fs::create_dir_all(&packaged).expect("建不了资源目录");
    std::fs::write(source.join("plugin-catalog.json"), "{}\n").expect("写不了源目录文件");
    std::fs::write(packaged.join("plugin-catalog.json"), "{}\n").expect("写不了资源目录文件");

    assert_eq!(
      plugin_catalog_from_paths(Some(packaged.clone()), &source, true),
      Some(source.clone())
    );
    assert_eq!(
      plugin_catalog_from_paths(Some(packaged.clone()), &source, false),
      Some(packaged)
    );

    std::fs::remove_dir_all(root).expect("清不了测试目录");
  }

  /**
   * **兜底的最后一档：两条路都走不通时，那句话得说得出下一步。**
   *
   * 拉起失败不在七档里（那七档说的是"连不上一个存在的后台服务"），所以这句是壳自己
   * 写的。它要满足 `control/rules/user-facing-copy.md` 的三段式：出了什么事、有什么后果、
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

  /// **内部标识不许抛给用户**（`control/rules/user-facing-copy.md`）：`reason_key` 那七个字符串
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
    assert_eq!(
      plugin_asset_path("topos-plugin://localhost/plugin-surface/session/ui%2Findex.js"),
      Some("/plugin-surface/session/ui%2Findex.js".to_string())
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

  /// 一个不理会任何人的长命进程：**用来扮演"不是壳拉起来的那一个"**。
  fn standin_daemon() -> Command {
    let mut command = Command::new("sh");
    command.arg("-c").arg("while :; do sleep 0.05; done");
    command
  }

  /**
   * 扮演后台服务：**在 stdin 上等一行，收到就把它写下来然后退出。**
   *
   * 这正是 `@topos/host` 那一侧 `watchShutdownLine` 的形状。写下收到的那一行是本轮的
   * 要害：只断言"进程没了"分不出**关停行**与**一刀砍死**，而这两者的差别恰恰是
   * 会话锁还不还、`daemon.json` 删不删。
   *
   * 没人写进来时 `read` 一直挂着——于是它同时也是个长命进程。
   */
  fn standin_daemon_awaiting_shutdown(mark: &std::path::Path) -> Command {
    let mut command = Command::new("sh");
    command
      .arg("-c")
      .arg(format!("read line; printf '%s' \"$line\" > \"${STANDIN_MARKFILE_ENV}\""))
      .env(STANDIN_MARKFILE_ENV, mark);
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
  /// 被拉起来那个进程收到关停行之后，把收到的那一行原样写进这个文件。
  const STANDIN_MARKFILE_ENV: &str = "TOPOS_TEST_STANDIN_MARKFILE";

  /**
   * **这条是整块改造的现场：壳退出之后，被它拉起来的那个后台服务跟着走。**
   *
   * ## 结论为什么反了过来
   *
   * 上一轮这里断言的是"它还活着"——那条产品决定（关掉应用之后后台作业继续跑）逼出
   * 三个咬合设计，合起来的后果是**没有任何普通用户够得着的动作能停掉它**：新版本
   * 发布后旧桌面端卸不掉、清不干净，因为旧进程一直占着可执行文件与单实例端口。
   * 产品决定已改成"应用不在跑就不执行后台作业"，于是这条用例说反话。
   *
   * ## 判据是两条，不是一条
   *
   *  1. 那个 pid 没了；
   *  2. **它是收到关停行才走的**（`mark` 文件里躺着那一行）。
   *
   * 少了第二条，"壳退出时把它一刀砍死"照样绿——而那正是本轮明确不要的东西：硬杀
   * 得到的是"停止收连接"之前就断电，会话锁不还、心跳不停、`daemon.json` 不删。
   *
   * 做法是真的起一个"壳的替身"进程——本测试二进制自己，跑下面那条 `#[ignore]` 的
   * 用例。替身用**产线那几段代码**（`detach` + `Stdio::piped()` 的 stdin）拉起一个
   * 等在 stdin 上的进程，把 pid 写出来，然后走 `adopt` → `shutdown` 这一对真函数、
   * **自己退出**。这一侧等它退干净，再看那个 pid 与那份留痕。
   *
   * 覆盖不到的那一半如实写在这里：Tauri 的关窗回调与 `RunEvent::Exit` 不在这条路上
   * （单测里造不出 `AppHandle`）。那两处由 `test/daemon-shell.test.ts` 扫源码守着，
   * 而**源码断言的区分力有限**——它挡得住"把那两个回调里的收场删掉"这种改法，挡不住
   * 一条绕开它的新路径。两条合起来才是这块的全部保护。
   */
  #[test]
  fn 壳退出之后后台服务跟着走了() {
    let pidfile = std::env::temp_dir().join(format!("topos-standin-{}", std::process::id()));
    let markfile = std::env::temp_dir().join(format!("topos-standin-mark-{}", std::process::id()));
    let _ = std::fs::remove_file(&pidfile);
    let _ = std::fs::remove_file(&markfile);
    let status = Command::new(std::env::current_exe().expect("拿不到测试二进制"))
      .args([
        "--exact",
        "tests::壳的替身把后台服务拉起来然后自己退出",
        "--ignored",
        "--test-threads",
        "1",
      ])
      .env(STANDIN_PIDFILE_ENV, &pidfile)
      .env(STANDIN_MARKFILE_ENV, &markfile)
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

    // 替身退出之前已经等过它了，这里的轮询只是为了不把断言压在一个时序假设上。
    let gone = poll_until(5_000, || !process_alive(pid));
    let mark = std::fs::read_to_string(&markfile).unwrap_or_default();
    // 收尾：万一它还在，谁起的谁收。
    let _ = Command::new("kill").arg(pid.to_string()).status();
    let _ = std::fs::remove_file(&markfile);

    assert!(gone, "壳的替身退出了，它拉起来的后台服务还在");
    assert_eq!(mark.trim(), "shutdown", "它不是收到关停行才走的——那就是被硬杀的");
  }

  /// 壳的替身。**只由上面那条用例以子进程方式调用**，所以标了 `#[ignore]`。
  #[test]
  #[ignore = "由「壳退出之后后台服务跟着走了」以子进程方式调用"]
  fn 壳的替身把后台服务拉起来然后自己退出() {
    let Ok(pidfile) = std::env::var(STANDIN_PIDFILE_ENV) else {
      panic!("没有 {STANDIN_PIDFILE_ENV}：这条用例不该被直接跑");
    };
    let markfile = std::env::var(STANDIN_MARKFILE_ENV).expect("没有留痕文件");
    let mut command = standin_daemon_awaiting_shutdown(std::path::Path::new(&markfile));
    // **产线那几段**：摘出壳的进程组，stdin 接管子、另外两根接 null。
    detach(&mut command);
    hide_console(&mut command);
    let child = command
      .stdin(Stdio::piped())
      .stdout(Stdio::null())
      .stderr(Stdio::null())
      .spawn()
      .expect("拉不起替身");
    std::fs::write(&pidfile, child.id().to_string()).expect("写不下 pid");

    /*
     * **走产线那一对真函数**：`adopt`（壳留住它）→ `shutdown`（壳收场）。
     *
     * 这两个函数收的都是 `&Daemon` 而不是 `AppHandle`，就是为了这一行能存在。
     * 把"退出时不带走它"改回去，唯一自然的落点是「`adopt` 里把句柄丢掉」——
     * 而那样一改，上面那条用例当场就红。
     */
    let state = Daemon::default();
    adopt(&state, child);
    shutdown(&state);
  }

  /**
   * **没 spawn 过就什么都不带走。**
   *
   * 真实场景：用户先跑了 `topos daemon start`（他明确要一个常驻服务），再打开桌面端。
   * 壳发现端口已被占用、连上去用，**它没有拉起过任何东西、手里没有句柄**——那么关窗
   * 这一下凭什么把人家的常驻服务带走。
   *
   * 于是生命周期的判据是**谁起的它**，不是一个配置项：没句柄就没有可以拿来停它的材料。
   */
  #[test]
  fn 不是壳拉起来的那一个_关窗时一动不动() {
    let mut outsider = standin_daemon()
      .stdin(Stdio::null())
      .stdout(Stdio::null())
      .stderr(Stdio::null())
      .spawn()
      .expect("拉不起替身");
    let pid = outsider.id();

    // 一个从没 `adopt` 过的状态：这就是"壳连上去用，但没拉起过"的那一刻。
    let state = Daemon::default();
    let started = std::time::Instant::now();
    shutdown(&state);
    let spent = started.elapsed();

    let mut seen = 0;
    let died = poll_until(300, || {
      if !process_alive(pid) {
        return true;
      }
      seen += 1;
      false
    });
    let _ = outsider.kill();
    let _ = outsider.wait();

    assert!(!died, "壳没拉起过它，却把它带走了");
    assert!(seen > 0, "一次都没观察到");
    // 手里没句柄时不许去等谁：等待只对自己拉起来的那个成立。
    assert!(spent < std::time::Duration::from_millis(500), "空手收场却等了 {spent:?}");
  }

  /**
   * **拉起来的那个不在壳的进程组里。**
   *
   * 光"不 kill 它"不够：`kill -TERM -<pgid>`（进程管理器与一堆重启脚本的常规做法）
   * 与终端的 Ctrl-C 都是**按进程组**广播的。留在壳的组里，现象会是"关掉应用之后
   * 后台作业不跑了"，与刚拆掉的 `--parent-pid` 一模一样，且没有一行代码说得出是谁干的。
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

  // ---- 后台换票恢复 ----

  #[test]
  fn late_ticket_failure_only_clears_the_session_that_sent_it() {
    let old = Session {
      port: 1,
      token: "old".to_owned(),
    };
    let current = Session {
      port: 2,
      token: "current".to_owned(),
    };
    let mut slot = Some(current.clone());
    assert!(!clear_session_if_current(&mut slot, &old));
    assert_eq!(slot.as_ref().map(|session| session.port), Some(2));
    assert!(clear_session_if_current(&mut slot, &current));
    assert!(slot.is_none());
  }

  #[test]
  fn closed_ticket_port_clears_session_and_starts_reconnect() {
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    drop(listener);
    let session = Session {
      port,
      token: "old".to_owned(),
    };
    let result = tauri::async_runtime::block_on(async {
      daemon_get(&session, "/ticket")
        .timeout(std::time::Duration::from_secs(2))
        .send()
        .await
    });
    let mut slot = Some(session.clone());
    let mut reconnected = false;
    assert!(recover_ticket_transport(
      result,
      || clear_session_if_current(&mut slot, &session),
      || reconnected = true,
    )
    .is_err());
    assert!(slot.is_none());
    assert!(reconnected);
  }

  #[test]
  fn truncated_ticket_body_clears_session_and_starts_reconnect() {
    use std::io::{Read, Write};

    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let session = Session {
      port: listener.local_addr().unwrap().port(),
      token: "old".to_owned(),
    };
    let server = std::thread::spawn(move || {
      let (mut socket, _) = listener.accept().unwrap();
      let mut request = [0_u8; 1];
      let mut header = Vec::new();
      while !header.ends_with(b"\r\n\r\n") {
        socket.read_exact(&mut request).unwrap();
        header.push(request[0]);
      }
      socket
        .write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 24\r\nConnection: close\r\n\r\n{")
        .unwrap();
    });
    let result = tauri::async_runtime::block_on(async {
      let response = daemon_get(&session, "/ticket")
        .timeout(std::time::Duration::from_secs(2))
        .send()
        .await
        .unwrap();
      assert!(response.status().is_success());
      response.bytes().await
    });
    server.join().unwrap();
    let mut slot = Some(session.clone());
    let mut reconnected = false;
    assert!(recover_ticket_transport(
      result,
      || clear_session_if_current(&mut slot, &session),
      || reconnected = true,
    )
    .is_err());
    assert!(slot.is_none());
    assert!(reconnected);
  }

  // ---- 「正在退出」门闩：诊断第 5 条那条重拉链 ----
  //
  // 链条：窗口隐藏后页面仍在跑 → 断线重连 → `mint_ticket` 发现会话凭证已被清掉 → `reconnect`
  // → `connect_once` 读不到记录 → `launch_daemon` 在退出途中又拉起一个后台服务。
  // `mint_ticket` / `reconnect` / `connect_once` 要 `AppHandle`，判定抽在下面这几个函数里测。

  /// 一个已经开始退出的壳状态。
  fn quitting() -> Daemon {
    let state = Daemon::default();
    assert!(state.quit.begin());
    state
  }

  #[test]
  fn 正在退出时页面来要票不会触发重连() {
    let state = quitting();
    let mut reconnected = false;

    let _ = ticket_without_session(Some(&state), || reconnected = true);

    assert!(!reconnected, "退出途中要票触发了重连——那正是把后台服务重新拉起来的第一环");
  }

  #[test]
  fn 正常运行时要票没有会话凭证就重连一轮() {
    let state = Daemon::default();
    let mut reconnected = false;

    let _ = ticket_without_session(Some(&state), || reconnected = true);

    assert!(reconnected, "会话凭证失效之后要票是唯一的恢复机会");
  }

  #[test]
  fn 正在退出时不再起连接线程() {
    let state = quitting();

    let started = reconnect_with(&state, || panic!("退出途中不许再起一轮连接"));

    assert!(!started);
    assert!(reconnect_with(&Daemon::default(), || {}), "正常运行时照常起");
  }

  /**
   * **拉起早于门闩、写出记录晚于门闩的那一个：交到 `adopt` 手里时当场请它收场。**
   *
   * 收尾线程已经取过句柄了；把它收进状态里，此后就没人停得掉它。
   */
  #[test]
  fn 退出途中才拉起来的那个当场请它收场_不留句柄() {
    let markfile = std::env::temp_dir().join(format!("topos-late-adopt-{}", std::process::id()));
    let _ = std::fs::remove_file(&markfile);
    let child = standin_daemon_awaiting_shutdown(&markfile)
      .stdin(Stdio::piped())
      .stdout(Stdio::null())
      .stderr(Stdio::null())
      .spawn()
      .expect("拉不起替身");
    let state = quitting();

    adopt(&state, child);
    let kept = state.child.lock().map(|slot| slot.is_some()).unwrap_or(true);
    let mark = std::fs::read_to_string(&markfile).unwrap_or_default();
    let _ = std::fs::remove_file(&markfile);

    assert!(!kept, "退出途中拉起来的那个被留在了状态里，此后没人停得掉");
    assert_eq!(mark.trim(), "shutdown", "它应当是收到关停行才走的");
  }

  // ---- S2：自己拉起的那一个用句柄判活 ----

  /// 一份指着 `pid`、端口 `port`、带着可兑凭据的记录。
  fn root_with_live_record(tag: &str, pid: u32, port: u16) -> std::path::PathBuf {
    let root = std::env::temp_dir().join(format!("topos-await-{tag}-{}", std::process::id()));
    std::fs::create_dir_all(&root).expect("建临时数据根");
    let record = format!(
      r#"{{"v":2,"address":"127.0.0.1","pid":{pid},"port":{port},"bootstrap":"{}"}}"#,
      "0123456789abcdef".repeat(4)
    );
    std::fs::write(root.join(daemon::ENDPOINT_FILENAME), record).expect("写记录");
    root
  }

  fn sleeper() -> std::process::Child {
    Command::new("sh")
      .args(["-c", "sleep 30"])
      .stdin(Stdio::null())
      .stdout(Stdio::null())
      .stderr(Stdio::null())
      .spawn()
      .expect("起不来替身")
  }

  /**
   * **记录是自己拉起的那个写的：用 `try_wait` 判活，一次外部进程查询都不起。**
   *
   * Windows 上那次查询是 `tasklist` 子进程，从前每一跳都起一个，冷启动关键路径上至少两次。
   * 替身判活函数一被调用就失败。
   */
  #[test]
  fn 自己拉起的那个用句柄判活_不起外部进程查询() {
    let listener = std::net::TcpListener::bind("127.0.0.1:0").expect("绑端口");
    let port = listener.local_addr().expect("取端口").port();
    let mut child = sleeper();
    let root = root_with_live_record("own", child.id(), port);

    let read = await_endpoint(&root, &mut child, &|_| panic!("自己拉起的那个不该再问外部进程"), 2_000);
    let _ = child.kill();
    let _ = child.wait();
    let _ = std::fs::remove_dir_all(&root);

    assert!(matches!(read, Ok(EndpointRead::Live { .. })), "{:?}", read.map(|one| endpoint_kind(&one)));
  }

  /// **记录不是它写的（别人留下的旧记录）：仍按进程号核实**——进程号复用与挂住两条判据都在那一侧。
  #[test]
  fn 记录不是自己拉起的那个写的_仍按进程号核实() {
    let listener = std::net::TcpListener::bind("127.0.0.1:0").expect("绑端口");
    let port = listener.local_addr().expect("取端口").port();
    let mut child = sleeper();
    let root = root_with_live_record("foreign", std::process::id(), port);
    let asked = std::cell::Cell::new(false);

    let read = await_endpoint(
      &root,
      &mut child,
      &|_| {
        asked.set(true);
        false
      },
      300,
    );
    let _ = child.kill();
    let _ = child.wait();
    let _ = std::fs::remove_dir_all(&root);

    assert!(asked.get(), "别人留下的记录必须按进程号核实");
    assert!(read.is_err(), "核实为不在的记录不许当成可连接");
  }
}

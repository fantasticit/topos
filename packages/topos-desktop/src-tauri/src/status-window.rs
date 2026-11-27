//! 任务状态窗仅装配窗口；状态和隐私均由宿主的统一投影提供。
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};

pub(super) const LABEL: &str = "task-status";

#[derive(serde::Serialize)]
pub(super) struct Display {
  id: String,
  name: String,
}

pub(super) fn displays(app: &AppHandle) -> Result<Vec<Display>, String> {
  let main = app.get_webview_window("main").ok_or("主窗口不可用")?;
  Ok(
    main
      .available_monitors()
      .map_err(|error| error.to_string())?
      .iter()
      .map(|monitor| Display {
        id: display_id(monitor),
        name: monitor
          .name()
          .cloned()
          .unwrap_or_else(|| "未命名显示器".into()),
      })
      .collect(),
  )
}

fn display_id(monitor: &tauri::Monitor) -> String {
  format!(
    "{}:{}:{}:{}",
    monitor.position().x,
    monitor.position().y,
    monitor.size().width,
    monitor.size().height
  )
}

pub(super) async fn configure(
  app: &AppHandle,
  enabled: bool,
  position: String,
  display: Option<String>,
) -> Result<(), String> {
  if app
    .try_state::<super::Daemon>()
    .is_some_and(|state| state.quit.is_closed())
  {
    return Err("应用正在退出，无法更改浮窗。".into());
  }
  if !enabled {
    if let Some(window) = app.get_webview_window(LABEL) {
      window.close().map_err(|error| error.to_string())?;
    }
    return Ok(());
  }
  if position != "top" && position != "bottom-right" {
    return Err("未知的浮窗位置。".into());
  }
  let main = app.get_webview_window("main").ok_or("主窗口不可用")?;
  let monitors = main
    .available_monitors()
    .map_err(|error| error.to_string())?;
  let selected = display.and_then(|id| {
    monitors
      .iter()
      .find(|monitor| display_id(monitor) == id)
      .cloned()
  });
  let monitor = selected
    .or(main.current_monitor().map_err(|error| error.to_string())?)
    .or(main.primary_monitor().map_err(|error| error.to_string())?)
    .ok_or("显示器不可用")?;
  let window = if let Some(window) = app.get_webview_window(LABEL) {
    window
  } else {
    let url = WebviewUrl::App("index.html?desktopSurface=task-status".into());
    let builder = WebviewWindowBuilder::new(app, LABEL, url)
      .title("任务状态")
      .inner_size(400.0, 360.0)
      .min_inner_size(300.0, 220.0)
      .decorations(true)
      .always_on_top(true)
      .skip_taskbar(true)
      .focused(false)
      .visible(false)
      .transparent(false)
      .theme(main.theme().ok())
      .background_color(super::window_background::background_for_data_root(
        super::data_root(app).as_deref(),
        main.theme().ok().map(|theme| {
          if theme == tauri::Theme::Dark {
            super::window_background::Scheme::Dark
          } else {
            super::window_background::Scheme::Light
          }
        }),
      ));
    // macOS 明确拒绝激活点击穿透；Windows 使用系统装饰与不透明背景。
    #[cfg(target_os = "macos")]
    let builder = builder.accept_first_mouse(false);
    builder.build().map_err(|error| error.to_string())?
  };
  let area = monitor.work_area();
  let scale = monitor.scale_factor();
  let width = 400.0 * scale;
  let height = 360.0 * scale;
  let (x, y) = if position == "top" {
    (
      area.position.x as f64 + (area.size.width as f64 - width).max(0.0) / 2.0,
      area.position.y as f64 + 16.0 * scale,
    )
  } else {
    (
      area.position.x as f64 + (area.size.width as f64 - width - 16.0 * scale).max(0.0),
      area.position.y as f64 + (area.size.height as f64 - height - 16.0 * scale).max(0.0),
    )
  };
  window
    .set_position(tauri::PhysicalPosition::new(x as i32, y as i32))
    .map_err(|error| error.to_string())?;
  show_without_activation(app, &window).await
}

// 原生句柄必须在实际显示的主线程回调中现取，不能跨关闭事件缓存裸指针。
async fn show_without_activation(
  app: &AppHandle,
  window: &tauri::WebviewWindow,
) -> Result<(), String> {
  let (sender, receiver) = tokio::sync::oneshot::channel();
  let window = window.clone();
  app
    .run_on_main_thread(move || {
      let quitting = window
        .app_handle()
        .try_state::<super::Daemon>()
        .is_some_and(|state| state.quit.is_closed());
      let result = if quitting {
        Err("应用正在退出，无法显示浮窗。".into())
      } else {
        show_native(&window)
      };
      let _ = sender.send(result);
    })
    .map_err(|error| error.to_string())?;
  receiver
    .await
    .map_err(|_| "浮窗显示未完成，请重试。".to_string())?
}

// Tauri 的 show() 在 macOS 会 makeKeyAndOrderFront，不能用于被动状态提醒。
#[cfg(target_os = "macos")]
fn show_native(window: &tauri::WebviewWindow) -> Result<(), String> {
  let native = window.ns_window().map_err(|error| error.to_string())?;
  unsafe {
    let native = native as *mut objc2::runtime::AnyObject;
    let _: () = objc2::msg_send![native, orderFrontRegardless];
  }
  Ok(())
}

#[cfg(target_os = "windows")]
fn show_native(window: &tauri::WebviewWindow) -> Result<(), String> {
  use windows::Win32::UI::WindowsAndMessaging::{ShowWindow, SW_SHOWNOACTIVATE};
  let native = window.hwnd().map_err(|error| error.to_string())?;
  unsafe {
    let _ = ShowWindow(native, SW_SHOWNOACTIVATE);
  }
  Ok(())
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
fn show_native(window: &tauri::WebviewWindow) -> Result<(), String> {
  window.show().map_err(|error| error.to_string())
}

pub(super) fn open_task(
  app: &AppHandle,
  workspace_id: String,
  session_id: String,
) -> Result<(), String> {
  if workspace_id.is_empty()
    || session_id.is_empty()
    || workspace_id.len() > 512
    || session_id.len() > 512
  {
    return Err("任务位置无效。".into());
  }
  let payload = serde_json::json!({"workspaceId": workspace_id, "sessionId": session_id});
  let main = app.get_webview_window("main").ok_or("主窗口不可用")?;
  main
    .eval(format!(
      "window.dispatchEvent(new CustomEvent('desktop-open-task', {{detail:{payload}}}))"
    ))
    .map_err(|error| error.to_string())?;
  super::show_main_window(app.clone());
  Ok(())
}

//! 菜单栏摘要是独立的本机内容窗；先隐藏建窗，主题与隐私确认后才显示。
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};

pub(super) fn open(app: &AppHandle) -> Result<(), String> {
  if let Some(window) = app.get_webview_window("desktop-summary") {
    place(app, &window);
    window.show().map_err(|error| error.to_string())?;
    return window.set_focus().map_err(|error| error.to_string());
  }
  let main = app.get_webview_window("main").ok_or("主窗口不可用。")?;
  let builder = WebviewWindowBuilder::new(app, "desktop-summary", WebviewUrl::App("index.html?desktopSurface=summary".into()))
    .title("梅莉 · 任务摘要").inner_size(320.0, 460.0).resizable(false)
    .decorations(false).always_on_top(true).skip_taskbar(true).visible(false)
    .transparent(false).theme(main.theme().ok())
    .background_color(super::window_background::background_for_data_root(
      super::data_root(app).as_deref(), super::window_background::system_scheme(),
    ));
  let window = builder.build().map_err(|error| error.to_string())?;
  // 按物理光标所在屏幕定位，不假设主屏原点；窗口完整保留在工作区内。
  place(app, &window);
  Ok(())
}
pub(super) fn ready(window: tauri::WebviewWindow) -> Result<(), String> {
  if window.label() != "desktop-summary" { return Err("此窗口不能显示摘要。".into()); }
  window.show().map_err(|error| error.to_string())?;
  window.set_focus().map_err(|error| error.to_string())
}

fn place(app: &AppHandle, window: &tauri::WebviewWindow) {
  if let Ok(cursor) = app.cursor_position() {
    if let Ok(Some(monitor)) = app.monitor_from_point(cursor.x, cursor.y) {
    let area = monitor.work_area();
    let scale = monitor.scale_factor();
    let x = (cursor.x - 160.0 * scale).clamp(area.position.x as f64, (area.position.x as f64 + area.size.width as f64 - 320.0 * scale).max(area.position.x as f64));
    let y = cursor.y.clamp(area.position.y as f64, (area.position.y as f64 + area.size.height as f64 - 460.0 * scale).max(area.position.y as f64));
    let _ = window.set_position(tauri::PhysicalPosition::new(x as i32, y as i32));
    }
  }
}

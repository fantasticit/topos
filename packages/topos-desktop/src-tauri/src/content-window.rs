//! 内容窗口先隐藏创建，呈现交给承载层在主题、隐私与编辑检查点就绪后接入。
use std::sync::atomic::{AtomicU64, Ordering};
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};
static NEXT_WINDOW: AtomicU64 = AtomicU64::new(1);

pub(super) async fn create(app: &AppHandle, surface_ref: String) -> Result<String, String> {
  let state = super::lifecycle::control_call(app, "desktop.lifecycle.inspect", serde_json::json!({})).await?;
  if state.get("preparing").and_then(|value| value.as_bool()) != Some(false) {
    return Err("退出检查正在进行，无法打开新窗口。请取消检查后重试。".into());
  }
  let main = app.get_webview_window("main").ok_or("主窗口当前不可用。")?;
  let id = NEXT_WINDOW.fetch_add(1, Ordering::SeqCst);
  let label = format!("content-{id}");
  let builder = WebviewWindowBuilder::new(app, &label, WebviewUrl::App("index.html?desktopSurface=content".into()))
    .title("工作内容")
    .inner_size(1000.0, 720.0)
    .min_inner_size(430.0, 300.0)
    .decorations(true)
    .visible(false)
    .focused(false)
    .transparent(false)
    .theme(main.theme().ok())
    .background_color(super::window_background::background_for_data_root(
      super::data_root(app).as_deref(), super::window_background::system_scheme(),
    ));
  #[cfg(target_os = "macos")]
  let builder = builder.accept_first_mouse(!super::focus_guard::effective());
  let window = builder.build().map_err(|_| "内容窗口未能创建。请重试。")?;
  if let Err(error) = super::content_placement::register(&window, surface_ref.clone()) {
    let _ = window.destroy();
    return Err(error);
  }
  if super::content_placement::restore(app, &window, surface_ref).await.is_err() { super::content_placement::failed(&label); }
  Ok(label)
}
pub(super) async fn target(app: &AppHandle, label: String) -> Result<String, String> {
  if !label.starts_with("content-") { return Err("目标窗口无效。".into()); }
  let deadline = tokio::time::Instant::now() + std::time::Duration::from_secs(12);
  loop {
    if let Some(id) = super::window_lifecycle::window_id(&label)? { return Ok(id); }
    if tokio::time::Instant::now() >= deadline {
      if let Some(window) = app.get_webview_window(&label) { let _ = window.destroy(); }
      return Err("目标窗口连接超时，内容仍保留在原窗口。".into());
    }
    tokio::time::sleep(std::time::Duration::from_millis(100)).await;
  }
}
pub(super) fn show(window: tauri::WebviewWindow) -> Result<(), String> {
  if !window.label().starts_with("content-") { return Err("目标窗口无效。".into()); }
  window.show().map_err(|error| error.to_string())?;
  super::content_placement::notify(&window);
  super::content_placement::changed(window.app_handle().clone(), window.label().to_string());
  window.set_focus().map_err(|error| error.to_string())
}
pub(super) fn reveal(app: AppHandle, window_id: String) -> Result<(), String> {
  let label = super::window_lifecycle::content_label(&window_id)?;
  let window = app.get_webview_window(&label).ok_or("内容窗口不可用。")?;
  show(window)
}
pub(super) async fn discard(app: AppHandle, label: String) -> Result<(), String> {
  if !label.starts_with("content-") { return Err("目标窗口无效。".into()); }
  if let Some(id) = super::window_lifecycle::window_id(&label)? {
    let snapshot = super::lifecycle::control_call(&app, "desktop.surfaces.read", serde_json::json!({})).await?;
    let owned = snapshot.get("leases").and_then(|value| value.as_array()).ok_or("无法确认内容归属，请恢复连接后重试。")?
      .iter().any(|entry| entry.get("windowId").and_then(|value| value.as_str()) == Some(id.as_str()));
    if owned { return Err("此窗口仍承载工作内容，请先移回主窗口。".into()); }
  }
  if let Some(window) = app.get_webview_window(&label) { window.destroy().map_err(|error| error.to_string())?; }
  Ok(())
}

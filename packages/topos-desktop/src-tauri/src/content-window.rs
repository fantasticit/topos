//! 内容窗口先隐藏创建，呈现交给承载层在主题、隐私与编辑检查点就绪后接入。
use std::sync::atomic::{AtomicU64, Ordering};
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};
static NEXT_WINDOW: AtomicU64 = AtomicU64::new(1);

pub(super) async fn create(app: &AppHandle) -> Result<String, String> {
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
  builder.build().map_err(|_| "内容窗口未能创建。请重试。")?;
  Ok(label)
}

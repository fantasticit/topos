//! 图标来源仅为发行包；没有授权变体时只报告默认图标，不接受任意路径。
use tauri::AppHandle;

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct DockState {
  supported: bool,
  effective_asset_id: &'static str,
  choices: Vec<&'static str>,
  additional_assets_available: bool,
}

pub(super) fn desktop_dock_state(app: AppHandle) -> DockState {
  DockState {
    supported: cfg!(target_os = "macos"),
    effective_asset_id: "default",
    choices: if app.default_window_icon().is_some() { vec!["default"] } else { vec![] },
    additional_assets_available: false,
  }
}

pub(super) async fn desktop_dock_select(app: AppHandle, asset_id: String) -> Result<(), String> {
  if asset_id != "default" { return Err("该图标不在已授权的发行资源中。请选择可用图标。".into()); }
  #[cfg(target_os = "macos")]
  {
    let (send, receive) = tokio::sync::oneshot::channel();
    app.run_on_main_thread(move || {
      unsafe {
        let application: *mut objc2::runtime::AnyObject = objc2::msg_send![objc2::class!(NSApplication), sharedApplication];
        let image: *mut objc2::runtime::AnyObject = std::ptr::null_mut();
        let _: () = objc2::msg_send![application, setApplicationIconImage: image];
      }
      let _ = send.send(());
    }).map_err(|_| "图标未能应用，请重试。")?;
    receive.await.map_err(|_| "图标应用未完成，请重试。")?;
    return Ok(());
  }
  #[cfg(not(target_os = "macos"))]
  { let _ = app; Err("当前系统不支持 Dock 图标选择。".into()) }
}

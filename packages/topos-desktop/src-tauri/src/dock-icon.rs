//! 桌面图标只接受发行白名单；系统应用失败时不更新选择。
use std::sync::Mutex;
use tauri::AppHandle;
#[cfg(target_os = "windows")]
use tauri::Manager;

const CHOICES: &[&str] = &["default", "portrait", "cat", "wordmark", "monogram", "dark"];
static SELECTED: Mutex<&str> = Mutex::new("default");
static WRITE: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct DockState {
  supported: bool,
  effective_asset_id: &'static str,
  choices: Vec<&'static str>,
  additional_assets_available: bool,
}

fn supported() -> bool { cfg!(any(target_os = "macos", target_os = "windows")) }
fn known(id: &str) -> Result<&'static str, String> {
  CHOICES.iter().copied().find(|candidate| *candidate == id)
    .ok_or_else(|| "该图标不可用，请选择列表中的图标。".into())
}
fn preference_path(app: &AppHandle) -> Result<std::path::PathBuf, String> {
  crate::data_root(app).map(|root| root.join("desktop").join("dock-icon.json"))
    .ok_or_else(|| "应用数据目录不可用。".into())
}
fn selected() -> &'static str { *SELECTED.lock().unwrap_or_else(|error| error.into_inner()) }

fn read_selection(path: &std::path::Path) -> &'static str {
  std::fs::read(path).ok()
    .and_then(|bytes| serde_json::from_slice::<String>(&bytes).ok())
    .and_then(|id| known(&id).ok()).unwrap_or("default")
}

fn save_selection(path: &std::path::Path, id: &str) -> Result<(), String> {
  known(id)?;
  std::fs::create_dir_all(path.parent().ok_or("应用数据目录不可用。")?)
    .map_err(|_| "图标设置未能保存。")?;
  let pending = path.with_extension("pending");
  let bytes = serde_json::to_vec(id).map_err(|_| "图标设置无法编码。")?;
  std::fs::write(&pending, bytes).and_then(|_| std::fs::rename(&pending, path))
    .map_err(|_| {
      let _ = std::fs::remove_file(pending);
      "图标设置未能保存。".to_string()
    })
}

pub(super) fn desktop_dock_state(_app: AppHandle) -> DockState {
  DockState {
    supported: supported(), effective_asset_id: selected(),
    choices: if supported() { CHOICES.to_vec() } else { vec![] },
    additional_assets_available: supported(),
  }
}

#[cfg(target_os = "macos")]
fn artwork(id: &str) -> &'static [u8] {
  match id {
    "portrait" => include_bytes!("../icons/variants/portrait.png"),
    "cat" => include_bytes!("../icons/variants/cat.png"),
    "wordmark" => include_bytes!("../icons/variants/wordmark.png"),
    "monogram" => include_bytes!("../icons/variants/monogram.png"),
    "dark" => include_bytes!("../icons/variants/dark.png"),
    _ => include_bytes!("../icons/icon.png"),
  }
}

#[cfg(target_os = "macos")]
fn apply(app: &AppHandle, id: &'static str) -> Result<(), String> {
  let bytes = artwork(id);
  let (send, receive) = std::sync::mpsc::sync_channel(1);
  app.run_on_main_thread(move || {
    // AppKit 图像创建和应用都在主线程；NSData 复制发行资源，不接收网页路径。
    let result = unsafe {
      use objc2::{class, msg_send, runtime::AnyObject};
      let data: *mut AnyObject = msg_send![class!(NSData), dataWithBytes: bytes.as_ptr(), length: bytes.len()];
      let allocated: *mut AnyObject = msg_send![class!(NSImage), alloc];
      let image: *mut AnyObject = msg_send![allocated, initWithData: data];
      if image.is_null() { Err("图标资源无法读取。".to_string()) }
      else {
        let application: *mut AnyObject = msg_send![class!(NSApplication), sharedApplication];
        let _: () = msg_send![application, setApplicationIconImage: image];
        let _: () = msg_send![image, release];
        Ok(())
      }
    };
    let _ = send.send(result);
  }).map_err(|_| "图标未能应用，请重试。")?;
  receive.recv().map_err(|_| "图标应用未完成，请重试。")?
}

#[cfg(target_os = "windows")]
fn apply(app: &AppHandle, id: &'static str) -> Result<(), String> {
  let icon = match id {
    "portrait" => tauri::include_image!("icons/variants/windows/portrait.png"),
    "cat" => tauri::include_image!("icons/variants/windows/cat.png"),
    "wordmark" => tauri::include_image!("icons/variants/windows/wordmark.png"),
    "monogram" => tauri::include_image!("icons/variants/windows/monogram.png"),
    "dark" => tauri::include_image!("icons/variants/windows/dark.png"),
    _ => tauri::include_image!("icons/icon.png"),
  };
  for (_, window) in app.webview_windows() {
    window.set_icon(icon.clone()).map_err(|_| "窗口图标未能应用，请重试。")?;
  }
  Ok(())
}
#[cfg(not(any(target_os = "macos", target_os = "windows")))]
fn apply(_app: &AppHandle, _id: &'static str) -> Result<(), String> {
  Err("当前系统不支持应用图标选择。".into())
}

pub(super) async fn desktop_dock_select(app: AppHandle, asset_id: String) -> Result<(), String> {
  let id = known(&asset_id)?;
  let _guard = WRITE.lock().await;
  let previous = selected();
  let handle = app.clone();
  // 避免等待主线程的系统调用阻塞异步运行时。
  let applied = tauri::async_runtime::spawn_blocking(move || apply(&handle, id)).await
    .map_err(|_| "图标应用未完成，请重试。".to_string()).and_then(|result| result);
  let result = applied.and_then(|_| save_selection(&preference_path(&app)?, id));
  if let Err(error) = result {
    let handle = app.clone();
    let _ = tauri::async_runtime::spawn_blocking(move || apply(&handle, previous)).await;
    return Err(error);
  }
  *SELECTED.lock().unwrap_or_else(|error| error.into_inner()) = id;
  Ok(())
}

pub(super) fn has_custom_selection() -> bool { selected() != "default" }
pub(super) fn restore(app: &AppHandle) {
  if !supported() { return; }
  let handle = app.clone();
  tauri::async_runtime::spawn(async move {
    let _guard = WRITE.lock().await;
    let saved = preference_path(&handle).map(|path| read_selection(&path)).unwrap_or("default");
    let result = tauri::async_runtime::spawn_blocking(move || apply(&handle, saved)).await;
    match result {
      Ok(Ok(())) => *SELECTED.lock().unwrap_or_else(|error| error.into_inner()) = saved,
      _ => eprintln!("启动时恢复应用图标失败，请在外观设置中重新选择。"),
    }
  });
}

#[cfg(test)]
mod tests {
  use super::*;
  #[test]
  fn 只接受发行白名单且拒绝路径() {
    for id in CHOICES { assert_eq!(known(id).unwrap(), *id); }
    for id in ["../icon.png", "/tmp/icon.png", "", "missing"] { assert!(known(id).is_err()); }
  }
  #[test]
  fn 保存后能恢复且损坏记录回退默认() {
    let root = std::env::temp_dir().join(format!("topos-icon-{}", std::process::id()));
    let path = root.join("dock-icon.json");
    assert_eq!(read_selection(&path), "default");
    save_selection(&path, "portrait").unwrap();
    assert_eq!(read_selection(&path), "portrait");
    save_selection(&path, "dark").unwrap();
    assert_eq!(read_selection(&path), "dark");
    assert!(save_selection(&path, "../missing").is_err());
    assert_eq!(read_selection(&path), "dark");
    std::fs::write(&path, b"invalid").unwrap();
    assert_eq!(read_selection(&path), "default");
    std::fs::remove_dir_all(root).unwrap();
  }
}

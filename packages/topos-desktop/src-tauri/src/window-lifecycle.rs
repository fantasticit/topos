//! 生命周期恢复凭据只留在对应原生窗口的内存，不落盘、不进入 URL。
use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};
use tauri::WebviewWindow;

#[derive(Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct WindowIdentity { window_id: String, recovery_key: String, host_epoch: String }
static IDENTITIES: OnceLock<Mutex<HashMap<String, WindowIdentity>>> = OnceLock::new();
fn identities() -> &'static Mutex<HashMap<String, WindowIdentity>> { IDENTITIES.get_or_init(|| Mutex::new(HashMap::new())) }

pub(super) fn remember(window: &WebviewWindow, identity: WindowIdentity) -> Result<(), String> {
  if [&identity.window_id, &identity.recovery_key, &identity.host_epoch].iter().any(|value| value.is_empty() || value.len() > 128) {
    return Err("窗口恢复信息无效。请重新连接。".into());
  }
  let mut entries = identities().lock().map_err(|_| "窗口恢复信息暂时不可用。")?;
  if entries.len() >= 64 && !entries.contains_key(window.label()) { return Err("窗口数量已达到上限。请先关闭其他窗口。".into()); }
  entries.insert(window.label().to_owned(), identity);
  Ok(())
}
pub(super) fn read(window: &WebviewWindow) -> Result<Option<WindowIdentity>, String> {
  Ok(identities().lock().map_err(|_| "窗口恢复信息暂时不可用。")?.get(window.label()).cloned())
}
pub(super) fn forget(label: &str) { if let Ok(mut entries) = identities().lock() { entries.remove(label); } }
pub(super) fn window_id(label: &str) -> Result<Option<String>, String> {
  Ok(identities().lock().map_err(|_| "窗口信息暂不可读取。")?.get(label).map(|entry| entry.window_id.clone()))
}
pub(super) fn content_label(window_id: &str) -> Result<String, String> {
  identities().lock().map_err(|_| "窗口信息暂不可读取。")?.iter()
    .find(|(label, identity)| label.starts_with("content-") && identity.window_id == window_id)
    .map(|(label, _)| label.clone()).ok_or_else(|| "内容窗口已不可用，请重新打开任务。".into())
}

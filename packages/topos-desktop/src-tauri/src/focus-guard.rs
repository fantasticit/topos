//! 激活点击策略只在原生建窗时设置；期望值与本进程实际生效值分开。
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::AppHandle;
static EFFECTIVE: AtomicBool = AtomicBool::new(false);

pub(super) fn requested(app: &AppHandle) -> bool {
  super::data_root(app)
    .and_then(|root| std::fs::read_to_string(root.join("desktop").join("config.json")).ok())
    .and_then(|text| serde_json::from_str::<serde_json::Value>(&text).ok())
    .and_then(|value| value.pointer("/windowBehavior/focusGuardRequested").and_then(|v| v.as_bool()))
    .unwrap_or(false)
}
pub(super) fn effective() -> bool { EFFECTIVE.load(Ordering::SeqCst) }

pub(super) fn applied(value: bool) { EFFECTIVE.store(value, Ordering::SeqCst); }
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct FocusGuardState {
  supported: bool,
  requested: bool,
  effective: bool,
  requires_restart: bool,
}
pub(super) fn state(app: &AppHandle) -> FocusGuardState {
  let requested = requested(app);
  let effective = EFFECTIVE.load(Ordering::SeqCst);
  FocusGuardState { supported: cfg!(target_os = "macos"), requested, effective,
    requires_restart: cfg!(target_os = "macos") && requested != effective }
}

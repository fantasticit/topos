//! 窗口几何由宿主持久化；原生壳只采集系统事实并应用宿主校正后的结果。
use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};
use serde_json::{json, Value};
use tauri::{AppHandle, Manager, WebviewWindow};

#[derive(Clone)]
struct Entry { surface_ref: String, generation: u64, normal: Value, restore_failed: bool }
static ENTRIES: OnceLock<Mutex<HashMap<String, Entry>>> = OnceLock::new();
static WRITES: OnceLock<tokio::sync::Mutex<()>> = OnceLock::new();
fn entries() -> &'static Mutex<HashMap<String, Entry>> { ENTRIES.get_or_init(|| Mutex::new(HashMap::new())) }
fn writes() -> &'static tokio::sync::Mutex<()> { WRITES.get_or_init(|| tokio::sync::Mutex::new(())) }
fn display(monitor: &tauri::Monitor) -> Value {
  let area = monitor.work_area();
  json!({ "displayRef": monitor.name(), "x": area.position.x, "y": area.position.y,
    "width": area.size.width, "height": area.size.height, "scale": monitor.scale_factor() })
}
fn geometry(window: &WebviewWindow) -> Result<Value, String> {
  let position = window.outer_position().map_err(|error| error.to_string())?;
  let size = window.inner_size().map_err(|error| error.to_string())?;
  let monitor = window.current_monitor().ok().flatten().or_else(|| window.app_handle().primary_monitor().ok().flatten()).ok_or("显示器信息暂不可用。")?;
  Ok(json!({ "x": position.x, "y": position.y, "width": size.width, "height": size.height,
    "displayRef": monitor.name(), "scale": monitor.scale_factor(), "screen": display(&monitor), "maximized": false }))
}
pub(super) async fn restore(app: &AppHandle, window: &WebviewWindow, surface_ref: String) -> Result<(), String> {
  let monitors = app.available_monitors().map_err(|error| error.to_string())?;
  let restored = super::lifecycle::control_call(app, "desktop.placement.restore", json!({
    "surfaceRef": surface_ref, "displays": monitors.iter().map(display).collect::<Vec<_>>()
  })).await?;
  if let Some(bounds) = restored.get("placement").filter(|value| value.is_object()) {
    let x = bounds.get("x").and_then(Value::as_i64).ok_or("窗口位置无法确认。")?;
    let y = bounds.get("y").and_then(Value::as_i64).ok_or("窗口位置无法确认。")?;
    let width = bounds.get("width").and_then(Value::as_f64).ok_or("窗口尺寸无法确认。")?;
    let height = bounds.get("height").and_then(Value::as_f64).ok_or("窗口尺寸无法确认。")?;
    // 先移入目标屏，使原生缩放状态更新，再应用该屏对应的物理尺寸。
    window.set_position(tauri::PhysicalPosition::new(x as i32, y as i32)).map_err(|error| error.to_string())?;
    window.set_size(tauri::PhysicalSize::new(width.round() as u32, height.round() as u32)).map_err(|error| error.to_string())?;
  }
  if let Ok(normal) = geometry(window) {
    if let Some(entry) = entries().lock().map_err(|_| "窗口位置暂不可用。")?.get_mut(window.label()) { entry.normal = normal; }
  }
  if restored.get("maximized").and_then(Value::as_bool) == Some(true) { window.maximize().map_err(|error| error.to_string())?; }
  Ok(())
}
pub(super) fn register(window: &WebviewWindow, surface_ref: String) -> Result<(), String> {
  let normal = geometry(window).unwrap_or(Value::Null);
  let mut values = entries().lock().map_err(|_| "窗口位置暂不可用。")?;
  if values.len() >= 64 { return Err("窗口数量已达到上限，请先关闭其他窗口。".into()); }
  values.insert(window.label().to_string(), Entry { surface_ref, generation: 0, normal, restore_failed: false });
  Ok(())
}
pub(super) fn failed(label: &str) {
  if let Ok(mut values) = entries().lock() { if let Some(entry) = values.get_mut(label) { entry.restore_failed = true; } }
}
pub(super) fn notify(window: &WebviewWindow) {
  let failed = entries().lock().ok().and_then(|values| values.get(window.label()).map(|entry| entry.restore_failed)).unwrap_or(false);
  if failed { let _ = window.eval("window.dispatchEvent(new Event('desktop-window-placement-error'))"); }
}
async fn persist(app: &AppHandle, label: &str) -> Result<(), String> {
  let _serial = writes().lock().await;
  let entry = entries().lock().map_err(|_| "窗口位置暂不可用。")?.get(label).cloned();
  let Some(entry) = entry else { return Ok(()); };
  let Some(window) = app.get_webview_window(label) else { return Ok(()); };
  if window.is_minimized().unwrap_or(true) { return Ok(()); }
  let Some(id) = super::window_lifecycle::window_id(label)? else { return Ok(()); };
  let leases = super::lifecycle::control_call(app, "desktop.surfaces.read", json!({})).await?;
  let owned = leases.get("leases").and_then(Value::as_array).is_some_and(|rows| rows.iter().any(|row|
    row.get("windowId").and_then(Value::as_str) == Some(id.as_str()) &&
    row.get("surfaceRef").and_then(Value::as_str) == Some(entry.surface_ref.as_str()) && row.get("moving").is_none()));
  if !owned { return Ok(()); }
  let current = geometry(&window)?;
  let mut placement = if window.is_maximized().unwrap_or(false) {
    if entry.normal.is_null() { return Ok(()); }
    let mut normal = entry.normal;
    normal["displayRef"] = current["displayRef"].clone();
    normal["maximized"] = json!(true);
    normal
  } else { current };
  // 每次保存前读取宿主修订，跨窗口写入串行化，不覆盖其他工作面的位置。
  let previous = super::lifecycle::control_call(app, "desktop.placement.read", json!({ "surfaceRef": entry.surface_ref })).await?;
  let revision = previous.get("revision").and_then(Value::as_u64).ok_or("窗口位置修订无法确认。")?;
  super::lifecycle::control_call(app, "desktop.placement.save", json!({ "surfaceRef": entry.surface_ref, "expectedRevision": revision, "placement": placement })).await?;
  {
    let mut values = entries().lock().map_err(|_| "窗口位置暂不可用。")?;
    if let Some(value) = values.get_mut(label) {
      if placement.get("maximized").and_then(Value::as_bool) != Some(true) { value.normal = std::mem::take(&mut placement); }
      value.restore_failed = false;
    }
  }
  let _ = window.eval("window.dispatchEvent(new Event('desktop-window-placement-saved'))");
  Ok(())
}
pub(super) fn changed(app: AppHandle, label: String) {
  let generation = if let Ok(mut values) = entries().lock() {
    if let Some(value) = values.get_mut(&label) { value.generation += 1; value.generation } else { return; }
  } else { return; };
  tauri::async_runtime::spawn(async move {
    tokio::time::sleep(std::time::Duration::from_millis(250)).await;
    let latest = entries().lock().ok().and_then(|values| values.get(&label).map(|value| value.generation));
    if latest != Some(generation) { return; }
    if persist(&app, &label).await.is_err() {
      if let Some(window) = app.get_webview_window(&label) { let _ = window.eval("window.dispatchEvent(new Event('desktop-window-placement-error'))"); }
    }
  });
}
pub(super) async fn flush(app: &AppHandle) {
  let labels = entries().lock().map(|values| values.keys().cloned().collect::<Vec<_>>()).unwrap_or_default();
  for label in labels { let _ = persist(app, &label).await; }
}
pub(super) fn forget(label: &str) { if let Ok(mut values) = entries().lock() { values.remove(label); } }

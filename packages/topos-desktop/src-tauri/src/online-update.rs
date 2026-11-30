//! 签名安装由原生层持有；普通安装包的网络与摘要由宿主负责。
#[path = "online-update-source.rs"]
mod source;
#[path = "online-update-menu.rs"]
mod menu;
pub use menu::menu_check;
use serde_json::{json, Value};
use std::sync::{
  atomic::{AtomicBool, Ordering},
  Mutex,
};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager};
use tauri_plugin_updater::{Update, UpdaterExt};

pub struct OnlineUpdate {
  state: Mutex<Value>,
  update: Mutex<Option<Update>>,
  bytes: Mutex<Option<Vec<u8>>>,
  busy: AtomicBool,
  beta: AtomicBool,
  automatic: AtomicBool,
}
impl OnlineUpdate {
  fn record_failure(&self, reason: String, installing: bool) {
    let mut state = self.state.lock().unwrap();
    apply_failure(&mut state, reason, installing);
    if state["phase"] == "failed" {
      *self.update.lock().unwrap() = None;
      *self.bytes.lock().unwrap() = None;
    }
  }
  fn prepare_check(&self) -> bool {
    let mut state = self.state.lock().unwrap();
    if protected_phase(&state) { return false; }
    *self.update.lock().unwrap() = None;
    *self.bytes.lock().unwrap() = None;
    *state = json!({"phase":"checking","route":"package"});
    true
  }
}
impl Default for OnlineUpdate {
  fn default() -> Self {
    Self {
      state: Mutex::new(json!({"phase":"idle","route":"package"})),
      update: Mutex::new(None),
      bytes: Mutex::new(None),
      busy: AtomicBool::new(false),
      beta: AtomicBool::new(false),
      automatic: AtomicBool::new(false),
    }
  }
}
fn snapshot(app: &AppHandle) -> Value {
  let service = app.state::<OnlineUpdate>();
  let mut value = service.state.lock().unwrap().clone();
  value["includePrerelease"] = json!(service.beta.load(Ordering::SeqCst));
  value["automatic"] = json!(service.automatic.load(Ordering::SeqCst));
  value["idleSupported"] = json!(cfg!(any(target_os = "macos", target_os = "windows")));
  value
}
fn set(app: &AppHandle, value: Value) {
  *app.state::<OnlineUpdate>().state.lock().unwrap() = value;
}
fn protected_phase(state: &Value) -> bool {
  matches!(state["phase"].as_str(), Some("downloading" | "ready" | "installing"))
}
fn try_begin(busy: &AtomicBool) -> bool {
  busy.compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst).is_ok()
}
fn apply_failure(state: &mut Value, reason: String, installing: bool) {
  // 安装屏障拒绝时仍处于 ready；已验证字节不失效。
  if !(installing && state["phase"] == "ready") {
    state["phase"] = json!("failed");
  }
  state["error"] = json!(reason);
}
fn failure(app: &AppHandle, reason: String) {
  app.state::<OnlineUpdate>().record_failure(reason, false);
}
fn signed_failure(app: &AppHandle, error: &tauri_plugin_updater::Error) -> String {
  let (code, reason) = source::updater_failure(error);
  let mut state = snapshot(app);
  state["errorCode"] = json!(code);
  set(app, state);
  reason.into()
}
async fn check_signed(app: &AppHandle, mut state: Value, endpoint: String, expected: Option<&str>) -> Result<(), String> {
  state["phase"] = json!("checking");
  state["route"] = json!("signed");
  set(app, state.clone());
  if let Err((code, reason)) = source::inspect(&endpoint).await {
    state["errorCode"] = json!(code);
    set(app, state);
    return Err(reason.into());
  }
  let updater = app.updater_builder()
    .endpoints(vec![endpoint.parse().map_err(|_| "更新地址无效，请联系管理员。")?])
    .map_err(|_| "签名更新配置无效，请从发布页安装已配置公钥的版本后重试。")?
    .timeout(Duration::from_secs(30)).build()
    .map_err(|_| "签名更新配置无效，请从发布页安装已配置公钥的版本后重试。")?;
  if let Some(update) = updater.check().await.map_err(|error| signed_failure(app, &error))? {
    if expected.is_some_and(|version| version != update.version) {
      return Err("发行版本与签名清单不一致，请稍后重新检查。".into());
    }
    state["candidate"] = json!({"version":update.version, "notes":update.body.as_deref().unwrap_or(""), "publishedAt":update.date.as_ref().map(|date| date.unix_timestamp() * 1000), "hasUpdater":true});
    state["phase"] = json!("available");
    *app.state::<OnlineUpdate>().update.lock().unwrap() = Some(update);
  } else {
    state["phase"] = json!("current");
    state["candidate"] = Value::Null;
  }
  state["error"] = Value::Null;
  state["errorCode"] = Value::Null;
  set(app, state);
  Ok(())
}
async fn check(app: &AppHandle) -> Result<(), String> {
  let service = app.state::<OnlineUpdate>();
  if !service.prepare_check() { return Ok(()); }
  let beta = service.beta.load(Ordering::SeqCst);
  let brand: Value = serde_json::from_str(include_str!("../../../../distribution/topos-brand.json"))
    .map_err(|_| "发行配置无法读取，请联系管理员。")?;
  let pubkey = app.config().plugins.0.get("updater").and_then(|v| v.get("pubkey"))
    .and_then(Value::as_str).unwrap_or("");
  // 独立签名端点不依赖源码仓库公开，也不先请求源码仓库的发行 API。
  if !pubkey.is_empty() && brand["updateEndpoint"].as_str().is_some() {
    let repository = brand["releaseRepository"].as_str().or_else(|| brand["repositoryUrl"].as_str()).unwrap_or("");
    let state = json!({"releasePage":format!("{}/releases", repository.trim_end_matches('/'))});
    return check_signed(app, state, source::endpoint(&brand, beta, None)?, None).await;
  }
  super::lifecycle::control_call(app, "release-update.check", json!({"includePrerelease":beta})).await?;
  loop {
    tokio::time::sleep(Duration::from_millis(250)).await;
    let mut state = super::lifecycle::control_call(app, "release-update.read", json!({})).await?;
    if state["phase"] == "checking" { continue; }
    if state["candidate"]["hasUpdater"] == true && !pubkey.is_empty() {
      let endpoint = source::endpoint(&brand, beta, state["candidate"]["tag"].as_str())?;
      let expected = state["candidate"]["version"].as_str().map(str::to_string);
      return check_signed(app, state, endpoint, expected.as_deref()).await;
    }
    if state["updaterPublished"] == true && !pubkey.is_empty() { state["route"] = json!("signed"); }
    set(app, state);
    return Ok(());
  }
}
async fn download(app: &AppHandle) -> Result<(), String> {
  let update = app.state::<OnlineUpdate>().update.lock().unwrap().clone();
  if let Some(update) = update {
    if let Err((code, reason)) = source::inspect(update.download_url.as_str()).await {
      let mut state = snapshot(app);
      state["errorCode"] = json!(code);
      set(app, state);
      return Err(reason.into());
    }
    let mut state = snapshot(app);
    state["errorCode"] = Value::Null;
    state["error"] = Value::Null;
    state["phase"] = json!("downloading");
    state["received"] = json!(0);
    set(app, state);
    let mut received = 0u64;
    let bytes = update
      .download(
        |chunk, total| {
          received += chunk as u64;
          let mut state = snapshot(app);
          state["received"] = json!(received);
          state["total"] = json!(total);
          set(app, state);
        },
        || {},
      )
      .await
      .map_err(|error| signed_failure(app, &error))?;
    *app.state::<OnlineUpdate>().bytes.lock().unwrap() = Some(bytes);
    let mut state = snapshot(app);
    state["phase"] = json!("ready");
    set(app, state);
  } else {
    let state = super::lifecycle::control_call(app, "release-update.download", json!({})).await?;
    set(app, state);
  }
  Ok(())
}
fn preferences_path(app: &AppHandle) -> Option<std::path::PathBuf> {
  app
    .path()
    .app_config_dir()
    .ok()
    .map(|p| p.join("online-update.json"))
}
fn save_preferences(app: &AppHandle) -> Result<(), String> {
  let path = preferences_path(app).ok_or("更新偏好目录不可用。")?;
  std::fs::create_dir_all(path.parent().unwrap()).map_err(|_| "更新偏好无法保存，请重试。")?;
  let state = snapshot(app);
  std::fs::write(
    path,
    json!({"beta":state["includePrerelease"],"automatic":state["automatic"]}).to_string(),
  )
  .map_err(|_| "更新偏好无法保存，请重试。".into())
}
pub async fn command(
  app: AppHandle,
  action: String,
  enabled: Option<bool>,
) -> Result<Value, String> {
  let service = app.state::<OnlineUpdate>();
  if action == "read" {
    let current = snapshot(&app);
    if current["route"] != "signed" && matches!(current["phase"].as_str(), Some("downloading")) {
      match super::lifecycle::control_call(&app, "release-update.read", json!({})).await {
        Ok(state) => set(&app, state),
        Err(e) => failure(&app, e),
      }
    }
    return Ok(snapshot(&app));
  }
  if !try_begin(&service.busy) {
    return Ok(snapshot(&app));
  }
  let result = match action.as_str() {
    "check" => check(&app).await,
    "download" if snapshot(&app)["phase"] == "available" => download(&app).await,
    "channel" if snapshot(&app)["phase"] != "downloading" => {
      service
        .beta
        .store(enabled.unwrap_or(false), Ordering::SeqCst);
      save_preferences(&app).and_then(|_| {
        *service.update.lock().unwrap() = None;
        *service.bytes.lock().unwrap() = None;
        set(&app, json!({"phase":"idle","route":"package"}));
        Ok(())
      })
    }
    "automatic"
      if snapshot(&app)["route"] == "signed"
        && cfg!(any(target_os = "macos", target_os = "windows")) =>
    {
      service
        .automatic
        .store(enabled.unwrap_or(false), Ordering::SeqCst);
      save_preferences(&app)
    }
    "install" if snapshot(&app)["phase"] == "ready" && snapshot(&app)["route"] == "signed" => {
      super::lifecycle::install_update(&app).await
    }
    _ => Err("当前更新状态不支持此操作，请重新检查更新。".into()),
  };
  if let Err(reason) = result {
    service.record_failure(reason, action == "install");
  }
  service.busy.store(false, Ordering::SeqCst);
  Ok(snapshot(&app))
}
pub fn install_staged(app: &AppHandle) -> Result<(), String> {
  let mut state = snapshot(app);
  state["phase"] = json!("installing");
  state["error"] = Value::Null;
  set(app, state);
  let service = app.state::<OnlineUpdate>();
  let update = service
    .update
    .lock()
    .unwrap()
    .clone()
    .ok_or("尚未准备好签名更新。")?;
  let bytes = service
    .bytes
    .lock()
    .unwrap()
    .take()
    .ok_or("更新文件不可用，请重新下载。")?;
  update
    .install(bytes)
    .map_err(|_| "更新安装失败，请重新启动应用后重试。".into())
}
pub fn start(app: AppHandle) {
  if let Some(path) = preferences_path(&app) {
    if let Ok(raw) = std::fs::read_to_string(path) {
      if let Ok(value) = serde_json::from_str::<Value>(&raw) {
        let service = app.state::<OnlineUpdate>();
        service.beta.store(value["beta"] == true, Ordering::SeqCst);
        service
          .automatic
          .store(value["automatic"] == true, Ordering::SeqCst);
      }
    }
  }
  tauri::async_runtime::spawn(async move {
    tokio::time::sleep(Duration::from_secs(10)).await;
    let mut last_check = Instant::now();
    let _ = command(app.clone(), "check".into(), None).await;
    loop {
      tokio::time::sleep(Duration::from_secs(30)).await;
      let _ = command(app.clone(), "read".into(), None).await;
      let current = snapshot(&app);
      if last_check.elapsed() >= Duration::from_secs(1800)
        && current["phase"] != "downloading"
        && current["phase"] != "ready"
      {
        let _ = command(app.clone(), "check".into(), None).await;
        last_check = Instant::now();
      }
      if current["automatic"] == true
        && current["route"] == "signed"
        && system_idle_seconds() >= 600.0
      {
        if current["phase"] == "available" {
          let _ = command(app.clone(), "download".into(), None).await;
        }
        if snapshot(&app)["phase"] == "ready" {
          // 未确认空闲、未保存内容或任务仍在运行时，不触发自动安装。
          if let Ok(readiness) =
            super::lifecycle::control_call(&app, "desktop.lifecycle.inspect", json!({})).await
          {
            if readiness["ready"] == true {
              let _ = command(app.clone(), "install".into(), None).await;
            }
          }
        }
      }
    }
  });
}
#[cfg(target_os = "macos")]
fn system_idle_seconds() -> f64 {
  #[link(name = "ApplicationServices", kind = "framework")]
  extern "C" {
    fn CGEventSourceSecondsSinceLastEventType(state: i32, event: u32) -> f64;
  }
  unsafe { CGEventSourceSecondsSinceLastEventType(1, u32::MAX) }
}
#[cfg(target_os = "windows")]
fn system_idle_seconds() -> f64 {
  #[repr(C)]
  struct LastInput {
    size: u32,
    tick: u32,
  }
  #[link(name = "user32")]
  extern "system" {
    fn GetLastInputInfo(info: *mut LastInput) -> i32;
  }
  #[link(name = "kernel32")]
  extern "system" {
    fn GetTickCount() -> u32;
  }
  let mut info = LastInput {
    size: std::mem::size_of::<LastInput>() as u32,
    tick: 0,
  };
  unsafe {
    if GetLastInputInfo(&mut info) == 0 {
      0.0
    } else {
      GetTickCount().wrapping_sub(info.tick) as f64 / 1000.0
    }
  }
}
#[cfg(not(any(target_os = "macos", target_os = "windows")))]
fn system_idle_seconds() -> f64 {
  0.0
}


#[cfg(test)]
mod tests {
  use super::*;
  #[test]
  fn 重复检查保护两条路线的下载和暂存() {
    for route in ["signed", "package"] {
      for phase in ["downloading", "ready", "installing"] {
        assert!(protected_phase(&json!({"route":route,"phase":phase})));
      }
      for phase in ["failed", "current", "available", "idle"] {
        assert!(!protected_phase(&json!({"route":route,"phase":phase})));
      }
    }
  }
  #[test]
  fn 路线切换清除旧暂存而重复托盘检查保留() {
    let service = OnlineUpdate::default();
    for route in ["signed", "package"] {
      *service.state.lock().unwrap() = json!({"phase":"ready","route":route});
      *service.bytes.lock().unwrap() = Some(vec![1, 2, 3]);
      assert!(!service.prepare_check());
      assert_eq!(*service.bytes.lock().unwrap(), Some(vec![1, 2, 3]));
      assert_eq!(service.state.lock().unwrap()["route"], route);
      *service.state.lock().unwrap() = json!({"phase":"failed","route":route});
      assert!(service.prepare_check());
      assert!(service.bytes.lock().unwrap().is_none());
      assert_eq!(service.state.lock().unwrap()["route"], "package");
    }
  }
  #[test]
  fn 同时操作只能有一个拥有者() {
    let busy = AtomicBool::new(false);
    assert!(try_begin(&busy));
    assert!(!try_begin(&busy));
    busy.store(false, Ordering::SeqCst);
    assert!(try_begin(&busy));
    let busy = std::sync::Arc::new(AtomicBool::new(false));
    let barrier = std::sync::Arc::new(std::sync::Barrier::new(8));
    let threads: Vec<_> = (0..8).map(|_| {
      let busy = busy.clone();
      let barrier = barrier.clone();
      std::thread::spawn(move || { barrier.wait(); usize::from(try_begin(&busy)) })
    }).collect();
    assert_eq!(threads.into_iter().map(|thread| thread.join().unwrap()).sum::<usize>(), 1);
  }
  #[test]
  fn 安装屏障拒绝仍可直接安装而真实失败需重新下载() {
    let service = OnlineUpdate::default();
    *service.state.lock().unwrap() = json!({"phase":"ready","route":"signed","candidate":{"version":"1.2.0"}});
    *service.bytes.lock().unwrap() = Some(vec![1, 2, 3]);
    let candidate = service.state.lock().unwrap()["candidate"].clone();
    service.record_failure("仍有未保存内容".into(), true);
    assert_eq!(service.state.lock().unwrap()["phase"], "ready");
    assert_eq!(service.state.lock().unwrap()["candidate"], candidate);
    assert_eq!(*service.bytes.lock().unwrap(), Some(vec![1, 2, 3]));
    assert!(!service.prepare_check());
    *service.state.lock().unwrap() = json!({"phase":"installing","route":"signed"});
    service.record_failure("安装失败".into(), true);
    assert_eq!(service.state.lock().unwrap()["phase"], "failed");
    assert!(service.bytes.lock().unwrap().is_none());
    assert!(service.prepare_check());
  }
}

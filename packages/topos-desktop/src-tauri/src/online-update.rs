//! 签名安装由原生层持有；普通安装包的网络与摘要由宿主负责。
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
fn failure(app: &AppHandle, reason: String) {
  let mut value = snapshot(app);
  value["phase"] = json!("failed");
  value["error"] = json!(reason);
  set(app, value);
}
async fn check(app: &AppHandle) -> Result<(), String> {
  let service = app.state::<OnlineUpdate>();
  set(app, json!({"phase":"checking","route":"package"}));
  *service.update.lock().unwrap() = None;
  *service.bytes.lock().unwrap() = None;
  let beta = service.beta.load(Ordering::SeqCst);
  super::lifecycle::control_call(
    app,
    "release-update.check",
    json!({"includePrerelease":beta}),
  )
  .await?;
  loop {
    tokio::time::sleep(Duration::from_millis(250)).await;
    let mut state = super::lifecycle::control_call(app, "release-update.read", json!({})).await?;
    if state["phase"] == "checking" {
      continue;
    }
    let pubkey = app
      .config()
      .plugins
      .0
      .get("updater")
      .and_then(|v| v.get("pubkey"))
      .and_then(Value::as_str)
      .unwrap_or("");
    if state["candidate"]["hasUpdater"] == true && !pubkey.is_empty() {
      let brand: Value =
        serde_json::from_str(include_str!("../../../../distribution/topos-brand.json"))
          .map_err(|_| "发行配置无法读取。")?;
      let repository = brand["repositoryUrl"].as_str().ok_or("发行仓库未配置。")?;
      let endpoint = if beta {
        format!(
          "{repository}/releases/download/{}/latest.json",
          state["candidate"]["tag"].as_str().ok_or("发行版本无效。")?
        )
      } else {
        format!("{repository}/releases/latest/download/latest.json")
      };
      let mut checking = state.clone();
      checking["phase"] = json!("checking");
      checking["route"] = json!("signed");
      set(app, checking);
      let updater = app
        .updater_builder()
        .endpoints(vec![endpoint.parse().map_err(|_| "更新地址无效。")?])
        .map_err(|_| "签名更新配置无效，请从项目仓库安装已配置公钥的发行版本后重试。")?
        .timeout(Duration::from_secs(30))
        .build()
        .map_err(|_| "签名更新配置无效，请从项目仓库安装已配置公钥的发行版本后重试。")?;
      if let Some(update) = updater
        .check()
        .await
        .map_err(|_| "签名更新清单读取失败，请重新检查。")?
      {
        if Some(update.version.as_str()) != state["candidate"]["version"].as_str() {
          return Err("发行版本与签名清单不一致，请稍后重新检查。".into());
        }
        *service.update.lock().unwrap() = Some(update);
        let mut signed = state;
        signed["phase"] = json!("available");
        signed["route"] = json!("signed");
        signed["error"] = Value::Null;
        set(app, signed);
        return Ok(());
      }
    }
    if state["updaterPublished"] == true && !pubkey.is_empty() {
      state["route"] = json!("signed");
    }
    set(app, state);
    return Ok(());
  }
}
async fn download(app: &AppHandle) -> Result<(), String> {
  let update = app.state::<OnlineUpdate>().update.lock().unwrap().clone();
  if let Some(update) = update {
    let mut state = snapshot(app);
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
      .map_err(|_| "签名更新下载或验签失败，请重新检查并下载。")?;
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
  if service.busy.swap(true, Ordering::SeqCst) {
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
    failure(&app, reason);
  }
  service.busy.store(false, Ordering::SeqCst);
  Ok(snapshot(&app))
}
pub fn install_staged(app: &AppHandle) -> Result<(), String> {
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
  let mut state = snapshot(app);
  state["phase"] = json!("installing");
  set(app, state);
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

/// 托盘入口不依赖设置页面是否已挂载，原生对话框始终能完成检查和安装。
pub fn menu_check(app: AppHandle) {
  use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};
  tauri::async_runtime::spawn(async move {
    let _ = command(app.clone(), "check".into(), None).await;
    let state = snapshot(&app);
    let available = state["phase"] == "available";
    let message = match state["phase"].as_str() {
      Some("available") => format!(
        "发现新版本 {}。\n{}",
        state["candidate"]["version"].as_str().unwrap_or(""),
        state["candidate"]["notes"]
          .as_str()
          .unwrap_or("")
          .chars()
          .take(1800)
          .collect::<String>()
      ),
      Some("current") => "当前应用已是最新版本。".into(),
      _ => state["error"]
        .as_str()
        .unwrap_or("更新检查未完成，请稍后重新检查。")
        .into(),
    };
    let handle = app.clone();
    let selected = tauri::async_runtime::spawn_blocking(move || {
      let buttons = if available {
        MessageDialogButtons::OkCancelCustom("下载更新".into(), "稍后".into())
      } else {
        MessageDialogButtons::OkCustom("关闭".into())
      };
      handle
        .dialog()
        .message(message)
        .title("应用更新")
        .buttons(buttons)
        .blocking_show()
    })
    .await
    .unwrap_or(false);
    if !available || !selected {
      return;
    }
    let _ = command(app.clone(), "download".into(), None).await;
    loop {
      let state = command(app.clone(), "read".into(), None)
        .await
        .unwrap_or_default();
      if state["phase"] != "downloading" {
        break;
      }
      tokio::time::sleep(Duration::from_millis(500)).await;
    }
    let state = snapshot(&app);
    let signed = state["route"] == "signed";
    let ready = state["phase"] == "ready";
    let message = if ready {
      if signed {
        "更新已通过签名验证，重启应用后完成安装。".into()
      } else {
        format!("安装包已通过 SHA256 校验。请打开下载目录，运行安装包或解压便携包，然后重新启动应用。\n{}", state["path"].as_str().unwrap_or(""))
      }
    } else {
      state["error"]
        .as_str()
        .unwrap_or("下载未完成，请重新检查并下载。")
        .into()
    };
    let handle = app.clone();
    let selected = tauri::async_runtime::spawn_blocking(move || {
      let buttons = if ready {
        MessageDialogButtons::OkCancelCustom(
          if signed {
            "重启并安装".into()
          } else {
            "打开下载目录".into()
          },
          "稍后".into(),
        )
      } else {
        MessageDialogButtons::OkCustom("关闭".into())
      };
      handle
        .dialog()
        .message(message)
        .title("应用更新")
        .buttons(buttons)
        .blocking_show()
    })
    .await
    .unwrap_or(false);
    if ready && selected {
      if signed {
        let result = command(app.clone(), "install".into(), None)
          .await
          .unwrap_or_default();
        if result["phase"] == "failed" {
          let message = result["error"]
            .as_str()
            .unwrap_or("安装未完成，请重新检查更新。")
            .to_string();
          app
            .dialog()
            .message(message)
            .title("更新未完成")
            .show(|_| {});
        }
      } else if let Some(path) = state["path"]
        .as_str()
        .and_then(|p| std::path::Path::new(p).parent())
      {
        use tauri_plugin_opener::OpenerExt;
        if app
          .opener()
          .open_path(path.to_string_lossy().as_ref(), None::<&str>)
          .is_err()
        {
          app
            .dialog()
            .message(format!(
              "下载目录未能打开，请在文件管理器中打开：{}",
              path.display()
            ))
            .title("应用更新")
            .show(|_| {});
        }
      }
    }
  });
}

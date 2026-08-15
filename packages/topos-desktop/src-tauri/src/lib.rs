//! Tauri 薄壳：窗口、对话框、更新器、spawn sidecar。
//! 领域 API 全部走 sidecar，本文件不得新增业务 invoke。

use serde::Deserialize;
use std::io::{BufRead, BufReader};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use tauri::{AppHandle, Manager, RunEvent, WindowEvent};

const INVOKE_ALLOWLIST: &[&str] = &["pick_path", "check_update"];

#[derive(Default)]
struct Sidecar(Mutex<Option<Child>>);

#[derive(Deserialize)]
struct HostHello {
  port: u16,
  token: String,
}

#[tauri::command]
fn pick_path(app: AppHandle) -> Result<Option<String>, String> {
  let _ = app;
  Err("dialog frontend hook".into())
}

#[tauri::command]
fn check_update() -> Result<bool, String> {
  Ok(false)
}

fn spawn_host(app: &AppHandle) -> Result<(u16, String), String> {
  let mut child = Command::new("topos-host")
    .stdout(Stdio::piped())
    .stderr(Stdio::inherit())
    .spawn()
    .map_err(|error| error.to_string())?;
  let stdout = child.stdout.take().ok_or("missing stdout")?;
  let mut reader = BufReader::new(stdout);
  let mut line = String::new();
  reader.read_line(&mut line).map_err(|error| error.to_string())?;
  let hello: HostHello = serde_json::from_str(line.trim()).map_err(|error| error.to_string())?;
  if let Some(state) = app.try_state::<Sidecar>() {
    *state.0.lock().unwrap() = Some(child);
  }
  Ok((hello.port, hello.token))
}

fn kill_sidecar(app: &AppHandle) {
  if let Some(state) = app.try_state::<Sidecar>() {
    if let Ok(mut guard) = state.0.lock() {
      if let Some(mut child) = guard.take() {
        let _ = child.kill();
      }
    }
  }
}

pub fn run() {
  tauri::Builder::default()
    .plugin(tauri_plugin_dialog::init())
    .plugin(tauri_plugin_updater::Builder::new().build())
    .manage(Sidecar::default())
    .invoke_handler(tauri::generate_handler![pick_path, check_update])
    .setup(|app| {
      let _ = INVOKE_ALLOWLIST;
      let handle = app.handle().clone();
      std::thread::spawn(move || {
        if let Ok((port, token)) = spawn_host(&handle) {
          if let Some(window) = handle.get_webview_window("main") {
            let encoded = serde_json::to_string(&token).unwrap_or_else(|_| "\"\"".into());
            let _ = window.eval(&format!("window.__TOPOS_PORT={port};window.__TOPOS_TOKEN={encoded};"));
          }
        }
      });
      Ok(())
    })
    .on_window_event(|window, event| {
      if matches!(event, WindowEvent::CloseRequested { .. }) {
        kill_sidecar(window.app_handle());
      }
    })
    .build(tauri::generate_context!())
    .expect("error while building topos-desktop")
    .run(|app, event| {
      if matches!(event, RunEvent::Exit) {
        kill_sidecar(app);
      }
    });
}

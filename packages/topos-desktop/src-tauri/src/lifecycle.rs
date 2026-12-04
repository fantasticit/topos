//! 所有显式退出先在宿主建立窗口与后台屏障；读取失败绝不退回直接退出。
use futures_util::{SinkExt, StreamExt};
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager, Window};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogResult};
use std::sync::atomic::{AtomicBool, Ordering};
use tokio_tungstenite::tungstenite::{client::IntoClientRequest, Message};

// 关闭选择与退出检查共用门闩，确认退出后直接交给检查流程。
static CHECKING: AtomicBool = AtomicBool::new(false);

const HIDE_TO_TRAY: &str = "后台运行";
const MINIMIZE_WINDOW: &str = "最小化窗口";
const EXIT_APPLICATION: &str = "退出梅莉";
const CANCEL_CLOSE: &str = "取消";

#[derive(Debug, PartialEq, Eq)]
enum WindowCloseAction {
  HideToTray,
  Minimize,
  Exit,
}

fn window_close_action(result: MessageDialogResult) -> Option<WindowCloseAction> {
  match result {
    MessageDialogResult::Custom(label) if label == HIDE_TO_TRAY => Some(WindowCloseAction::HideToTray),
    MessageDialogResult::Custom(label) if label == MINIMIZE_WINDOW => Some(WindowCloseAction::Minimize),
    MessageDialogResult::Custom(label) if label == EXIT_APPLICATION => Some(WindowCloseAction::Exit),
    _ => None,
  }
}

pub(super) fn request_window_close(window: &Window) {
  if CHECKING.swap(true, Ordering::SeqCst) {
    return;
  }
  let app = window.app_handle().clone();
  let (background_action, description) = if app.tray_by_id("main").is_some() {
    let location = match std::env::consts::OS {
      "windows" => "任务栏通知区域",
      "macos" => "菜单栏",
      _ => "系统托盘",
    };
    (
      HIDE_TO_TRAY,
      format!("后台运行会隐藏窗口，正在运行的任务可继续执行。\n可从{location}重新打开梅莉。"),
    )
  } else {
    let recovery = match std::env::consts::OS {
      "windows" => "可从任务栏恢复窗口。",
      "macos" => "可从程序坞恢复窗口。",
      _ => "再次打开梅莉可恢复窗口。",
    };
    (MINIMIZE_WINDOW, format!("最小化后，梅莉会继续运行。\n{recovery}"))
  };
  let dialog = app.dialog()
    .message(description)
    .title("关闭窗口后，梅莉是否继续运行？")
    .parent(window)
    .buttons(MessageDialogButtons::YesNoCancelCustom(
      background_action.into(), EXIT_APPLICATION.into(), CANCEL_CLOSE.into(),
    ));
  let window = window.clone();
  dialog.show_with_result(move |result| {
    match window_close_action(result) {
      Some(WindowCloseAction::HideToTray) => { let _ = window.hide(); }
      Some(WindowCloseAction::Minimize) => { let _ = window.minimize(); }
      Some(WindowCloseAction::Exit) => return start_exit(app, false),
      None => {}
    }
    CHECKING.store(false, Ordering::SeqCst);
  });
}

pub(super) fn request_exit(app: AppHandle, restart: bool) {
  if CHECKING.swap(true, Ordering::SeqCst) { return; }
  start_exit(app, restart);
}

fn start_exit(app: AppHandle, restart: bool) {
  tauri::async_runtime::spawn(async move {
    // 位置元数据尽力写入；服务失联不能使退出检查无限等待。
    let _ = tokio::time::timeout(std::time::Duration::from_secs(2), super::content_placement::flush(&app)).await;
    if let Err(message) = guarded_exit(&app, restart, false, false, None).await {
      let _ = app.emit("desktop-lifecycle-blocked", &message);
      super::show_main_window(app.clone());
      let state = control_call(&app, "desktop.lifecycle.inspect", json!({})).await.ok();
      let discard = state.as_ref().is_some_and(only_drafts);
      let dialog_app = app.clone();
      let chosen = tauri::async_runtime::spawn_blocking(move || {
        let body = if discard {
          "有未保存的内容或未发送的草稿。仍要退出将丢弃这些内容。".to_string()
        } else {
          format!("{message}\n可以隐藏到后台继续运行，或返回应用处理。")
        };
        dialog_app.dialog().message(body).title("暂时无法退出")
          .buttons(MessageDialogButtons::OkCancelCustom(
            if discard { "仍要退出".into() } else { "隐藏到后台".into() }, "返回应用".into()))
          .blocking_show()
      }).await.unwrap_or(false);
      if chosen && discard {
        if let Err(message) = guarded_exit(&app, restart, true, false, None).await {
          // 二次检查可能发现刚开始的任务；不复用用户对草稿的同意去结束任务。
          let dialog_app = app.clone();
          let _ = tauri::async_runtime::spawn_blocking(move || {
            dialog_app.dialog().message(message).title("退出检查未通过")
              .buttons(MessageDialogButtons::OkCustom("返回应用".into())).blocking_show();
          }).await;
        }
      } else if chosen {
        for window in app.webview_windows().values() { let _ = window.hide(); }
      }
    }
    CHECKING.store(false, Ordering::SeqCst);
  });
}

pub(super) async fn install_update(app: &AppHandle, package: Option<Value>) -> Result<(), String> {
  if CHECKING.swap(true, Ordering::SeqCst) { return Err("另一退出检查正在进行，请稍后重试。".into()); }
  let result = match package {
    Some(state) => install_package(app, state).await,
    None => guarded_exit(app, true, false, true, None).await,
  };
  CHECKING.store(false, Ordering::SeqCst);
  result
}

async fn install_package(app: &AppHandle, mut state: Value) -> Result<(), String> {
  state["phase"] = json!("installing");
  state["error"] = Value::Null;
  super::online_update::set(app, state.clone());
  let identifier = app.config().identifier.clone();
  let source = state.clone();
  let prepared = tauri::async_runtime::spawn_blocking(move || super::package_update::prepare(&source, &identifier))
    .await.map_err(|_| "无法准备更新，请重新检查。")?;
  let prepared = match prepared {
    Ok(prepared) => prepared,
    Err(error) => {
      if error.kind() == std::io::ErrorKind::InvalidData {
        state["path"] = Value::Null;
        state["sha256"] = Value::Null;
      } else {
        state["phase"] = json!("ready");
      }
      super::online_update::set(app, state);
      return Err(error.to_string());
    }
  };
  let result = guarded_exit(app, true, false, false, Some(prepared)).await;
  if result.is_err() {
    state["phase"] = json!("ready");
    super::online_update::set(app, state);
  }
  result
}

fn only_drafts(state: &Value) -> bool {
  state.get("blockers").and_then(Value::as_array).is_some_and(|items| {
    !items.is_empty() && items.iter().all(|item| item.as_str() == Some("dirty"))
  })
}

async fn guarded_exit(app: &AppHandle, restart: bool, discard_drafts: bool, update: bool, package: Option<super::package_update::Prepared>) -> Result<(), String> {
  let session = super::session_of(app).ok_or("后台连接不可用，请恢复连接后重试。")?;
  let mut request = format!("ws://127.0.0.1:{}/control", session.port)
    .into_client_request().map_err(|_| "无法建立退出检查通道。")?;
  request.headers_mut().insert("x-topos-token", session.token.parse().map_err(|_| "无法确认退出检查身份。")?);
  let (mut socket, _) = tokio_tungstenite::connect_async(request).await.map_err(|_| "退出检查连接失败，请重试。")?;
  let kind = if restart { "restart" } else { "quit" };
  socket.send(Message::Text(json!({"jsonrpc":"2.0","id":1,"method":"desktop.lifecycle.prepare","params":{"kind":kind,"discardDrafts":discard_drafts}}).to_string().into()))
    .await.map_err(|_| "退出检查未发送，请重试。")?;
  let reply = tokio::time::timeout(std::time::Duration::from_secs(8), socket.next()).await
    .map_err(|_| "窗口未及时确认，请保存内容后重试。")?.ok_or("退出检查连接已中断。")?
    .map_err(|_| "退出检查读取失败。")?;
  let value: Value = serde_json::from_str(reply.to_text().map_err(|_| "退出检查格式无效。")?)
    .map_err(|_| "退出检查格式无效。")?;
  let token = value.pointer("/result/token").and_then(Value::as_str).ok_or_else(|| reply_reason(&value, "仍有未完成的任务或未保存内容，请处理后重试。"))?;
  socket.send(Message::Text(json!({"jsonrpc":"2.0","id":2,"method":"desktop.lifecycle.handoff","params":{"token":token}}).to_string().into()))
    .await.map_err(|_| "退出交接未发送。")?;
  let reply = tokio::time::timeout(std::time::Duration::from_secs(5), socket.next()).await
    .map_err(|_| "退出交接未确认，请重试。")?.ok_or("退出交接连接已中断。")?
    .map_err(|_| "退出交接读取失败。")?;
  let value: Value = serde_json::from_str(reply.to_text().map_err(|_| "退出交接格式无效。")?)
    .map_err(|_| "退出交接格式无效。")?;
  if value.pointer("/result/authorized").and_then(Value::as_bool) != Some(true) {
    return Err("退出检查已失效，请重新检查。".into());
  }
  let update = update || super::online_update::install_on_exit(app);
  if restart || update {
    if let Some(state) = app.try_state::<super::Daemon>() {
      if !state.quit.begin() { return Err("另一退出操作正在进行。".into()); }
    }
    for window in app.webview_windows().values() { let _ = window.hide(); }
    let owned = app.clone();
    // 关闭服务前仍持有 socket；交接失败由连接关闭和有效期释放宿主屏障。
    if tauri::async_runtime::spawn_blocking(move || super::shutdown_from(&owned)).await.is_err() {
      if let Some(state) = app.try_state::<super::Daemon>() { state.quit.cancel(); }
      return Err("后台服务交接未完成，应用已保留。请重新连接后重试。".into());
    }
    let package_handoff = package.is_some();
    let install = if let Some(package) = package {
      package.handoff()
    } else if update {
      super::online_update::install_staged(app)
    } else {
      Ok(())
    };
    recover_failed_install(install, || {
      if let Some(state) = app.try_state::<super::Daemon>() { state.quit.cancel(); }
      super::reopen_in_place(app);
    })?;
    if restart && !package_handoff { app.restart(); } else { app.exit(0); }
  } else {
    super::begin_verified_quit(app);
    let _ = tokio::time::timeout(std::time::Duration::from_secs(30), socket.next()).await;
  }
  // 不主动关闭：宿主退出关闭连接；本函数返回时进程退出门闩已关闭。
  Ok(())
}

fn recover_failed_install(result: Result<(), String>, recover: impl FnOnce()) -> Result<(), String> {
  if result.is_err() { recover(); }
  result
}
fn reply_reason(value: &Value, fallback: &str) -> String {
  value.pointer("/error/message").and_then(Value::as_str)
    .filter(|reason| !reason.trim().is_empty()).unwrap_or(fallback).to_string()
}

/// 原生模块内部的只读/投影调用，不向页面开放任意 RPC invoke。
pub(super) async fn control_call(app: &AppHandle, method: &str, params: Value) -> Result<Value, String> {
  let session = super::session_of(app).ok_or("后台服务暂不可用，请恢复连接后重试。")?;
  let mut request = format!("ws://127.0.0.1:{}/control", session.port).into_client_request().map_err(|_| "后台服务暂不可用，请恢复连接后重试。")?;
  request.headers_mut().insert("x-topos-token", session.token.parse().map_err(|_| "后台服务暂不可用，请恢复连接后重试。")?);
  let (mut socket, _) = tokio_tungstenite::connect_async(request).await.map_err(|_| "后台服务暂不可用，请恢复连接后重试。")?;
  socket.send(Message::Text(json!({"jsonrpc":"2.0","id":1,"method":method,"params":params}).to_string().into()))
    .await.map_err(|_| "后台服务暂不可用，请恢复连接后重试。")?;
  let reply = tokio::time::timeout(std::time::Duration::from_secs(3), socket.next()).await
    .map_err(|_| "后台服务暂不可用，请恢复连接后重试。")?.ok_or("后台服务暂不可用，请恢复连接后重试。")?.map_err(|_| "后台服务暂不可用，请恢复连接后重试。")?;
  let value: Value = serde_json::from_str(reply.to_text().map_err(|_| "后台服务暂不可用，请恢复连接后重试。")?).map_err(|_| "后台服务暂不可用，请恢复连接后重试。")?;
  value.get("result").cloned().ok_or_else(|| reply_reason(&value, "后台服务未能完成操作，请稍后重试。"))
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn 只有明确选择退出才发起退出() {
    assert_eq!(
      window_close_action(MessageDialogResult::Custom(EXIT_APPLICATION.into())),
      Some(WindowCloseAction::Exit),
    );
    assert_eq!(window_close_action(MessageDialogResult::Custom(CANCEL_CLOSE.into())), None);
    assert_eq!(window_close_action(MessageDialogResult::Cancel), None);
  }

  #[test]
  fn 缩小按所选入口隐藏到托盘或最小化窗口() {
    assert_eq!(
      window_close_action(MessageDialogResult::Custom(HIDE_TO_TRAY.into())),
      Some(WindowCloseAction::HideToTray),
    );
    assert_eq!(
      window_close_action(MessageDialogResult::Custom(MINIMIZE_WINDOW.into())),
      Some(WindowCloseAction::Minimize),
    );
  }

  #[test]
  fn 安装失败触发服务与前端恢复而成功不恢复() {
    let mut recovered = 0;
    let error = recover_failed_install(Err("安装失败".into()), || recovered += 1);
    assert_eq!(recovered, 1);
    assert_eq!(error.unwrap_err(), "安装失败");
    assert!(recover_failed_install(Ok(()), || recovered += 1).is_ok());
    assert_eq!(recovered, 1);
    assert_eq!(reply_reason(&json!({"error":{"message":"仍有任务运行，请结束后重试。"}}), "默认"), "仍有任务运行，请结束后重试。");
  }
  #[test]
  fn discard_consent_never_overrides_background_or_unknown_state() {
    assert!(only_drafts(&json!({"blockers":["dirty"]})));
    assert!(!only_drafts(&json!({"blockers":["dirty","running"]})));
    assert!(!only_drafts(&json!({"blockers":["window-unavailable"]})));
    assert!(!only_drafts(&json!({"blockers":[]})));
    assert!(!only_drafts(&Value::Null));
  }
}

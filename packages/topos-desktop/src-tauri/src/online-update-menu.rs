//! 托盘复用同一更新服务，保持下载与安装的状态归属。
use super::{can_install, command, snapshot};
use std::path::Path;
use std::time::Duration;
use tauri::AppHandle;
/// 托盘入口不依赖设置页面是否已挂载，原生对话框始终能完成检查和安装。
pub fn menu_check(app: AppHandle) {
  use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};
  tauri::async_runtime::spawn(async move {
    let _ = command(app.clone(), "check".into(), None).await;
    let state = snapshot(&app);
    if state["phase"] == "ready" {
      offer_install(&app, &state).await;
      return;
    }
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
      Some("downloading") => "正在下载并验证更新，请稍后查看。".into(),
      Some("installing") => "正在准备安装更新，请稍候。".into(),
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
    offer_install(&app, &snapshot(&app)).await;
  });
}

async fn offer_install(app: &AppHandle, state: &serde_json::Value) {
  use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};
  let installable = can_install(state);
  let ready = state["phase"] == "ready";
  let message = if ready {
    if installable {
      "更新已验证，重启后将自动完成安装。".into()
    } else {
      format!(
        "安装包已验证，请打开下载目录手动安装。\n{}",
        state["path"].as_str().unwrap_or("")
      )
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
        if installable {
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
    if installable {
      let result = command(app.clone(), "install".into(), None)
        .await
        .unwrap_or_default();
      if let Some(message) = result["error"].as_str() {
        show_install_failure(app, &result, message);
      }
    } else if let Some(directory) = verified_download_directory(state) {
      open_download_directory(app, directory);
    }
  }
}

fn verified_download_directory(state: &serde_json::Value) -> Option<&Path> {
  if state["phase"] != "ready" || !state["sha256"].is_string() {
    return None;
  }
  Path::new(state["path"].as_str()?).parent()
}

fn show_install_failure(app: &AppHandle, state: &serde_json::Value, message: &str) {
  use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};
  let dialog = app.dialog().message(message).title("更新未完成");
  if let Some(directory) = verified_download_directory(state) {
    let directory = directory.to_path_buf();
    let handle = app.clone();
    dialog
      .buttons(MessageDialogButtons::OkCancelCustom("打开下载目录".into(), "关闭".into()))
      .show(move |selected| {
        if selected {
          open_download_directory(&handle, &directory);
        }
      });
  } else {
    dialog
      .buttons(MessageDialogButtons::OkCustom("关闭".into()))
      .show(|_| {});
  }
}

fn open_download_directory(app: &AppHandle, directory: &Path) {
  use tauri_plugin_dialog::DialogExt;
  use tauri_plugin_opener::OpenerExt;
  if app
    .opener()
    .open_path(directory.to_string_lossy().as_ref(), None::<&str>)
    .is_err()
  {
    app
      .dialog()
      .message(format!(
        "下载目录未能打开，请在文件管理器中打开：{}",
        directory.display()
      ))
      .title("应用更新")
      .show(|_| {});
  }
}

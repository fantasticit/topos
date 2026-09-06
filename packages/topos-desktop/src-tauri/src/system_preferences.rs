use tauri::AppHandle;
use tauri_plugin_autostart::ManagerExt as AutostartExt;

#[cfg_attr(target_os = "macos", allow(dead_code))]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum NotificationPermission {
  Granted,
  Denied,
  Default,
  Unavailable,
}

impl NotificationPermission {
  pub(super) fn key(self) -> &'static str {
    match self {
      Self::Granted => "granted",
      Self::Denied => "denied",
      Self::Default => "default",
      Self::Unavailable => "unavailable",
    }
  }
}

pub(super) fn notification_delivery_allowed(permission: NotificationPermission) -> bool {
  delivery_allowed_for(permission, cfg!(target_os = "macos"))
}

fn delivery_allowed_for(
  permission: NotificationPermission,
  requires_explicit_authorization: bool,
) -> bool {
  !requires_explicit_authorization || permission == NotificationPermission::Granted
}

pub(super) fn autostart_enabled(app: &AppHandle) -> Result<bool, String> {
  let enabled = app.autolaunch().is_enabled().map_err(|error| error.to_string())?;
  if !enabled {
    return Ok(false);
  }
  platform_entry_matches(app)
}

pub(super) fn set_autostart(app: &AppHandle, enabled: bool) -> Result<(), String> {
  let manager = app.autolaunch();
  if !enabled {
    return manager.disable().map_err(|error| error.to_string());
  }
  enable_autostart_transaction(
    || manager.enable().map_err(|error| error.to_string()),
    || repair_platform_entry(app),
    || manager.disable().map_err(|error| error.to_string()),
  )
}

fn enable_autostart_transaction(
  enable: impl FnOnce() -> Result<(), String>,
  repair: impl FnOnce() -> Result<(), String>,
  rollback: impl FnOnce() -> Result<(), String>,
) -> Result<(), String> {
  enable()?;
  if let Err(error) = repair() {
    return match rollback() {
      Ok(()) => Err(error),
      Err(rollback_error) => Err(format!("{error}；撤销开机自启也失败：{rollback_error}")),
    };
  }
  Ok(())
}

#[cfg(target_os = "macos")]
pub(super) async fn notification_permission() -> Result<NotificationPermission, String> {
  use block2::RcBlock;
  use objc2_user_notifications::{UNAuthorizationStatus, UNUserNotificationCenter};

  let (sender, receiver) = tokio::sync::oneshot::channel();
  {
    let sender = std::sync::Mutex::new(Some(sender));
    let handler = RcBlock::new(move |settings: std::ptr::NonNull<
      objc2_user_notifications::UNNotificationSettings,
    >| {
      // SAFETY: UserNotifications guarantees a non-null settings object for this callback.
      let status = unsafe { settings.as_ref() }.authorizationStatus();
      let permission = match status {
        UNAuthorizationStatus::Denied => NotificationPermission::Denied,
        UNAuthorizationStatus::Authorized
        | UNAuthorizationStatus::Provisional
        | UNAuthorizationStatus::Ephemeral => NotificationPermission::Granted,
        _ => NotificationPermission::Default,
      };
      if let Ok(mut slot) = sender.lock() {
        if let Some(sender) = slot.take() {
          let _ = sender.send(permission);
        }
      }
    });
    UNUserNotificationCenter::currentNotificationCenter()
      .getNotificationSettingsWithCompletionHandler(&handler);
  }
  tokio::time::timeout(std::time::Duration::from_secs(5), receiver)
    .await
    .map_err(|_| "读取系统通知权限超时。请稍后重试。".to_string())?
    .map_err(|error| format!("无法读取系统通知权限：{error}"))
}

#[cfg(not(target_os = "macos"))]
pub(super) async fn notification_permission() -> Result<NotificationPermission, String> {
  Ok(NotificationPermission::Unavailable)
}

#[cfg(target_os = "macos")]
pub(super) async fn request_notification_permission() -> Result<NotificationPermission, String> {
  use block2::RcBlock;
  use objc2_user_notifications::{UNAuthorizationOptions, UNUserNotificationCenter};

  let (sender, receiver) = tokio::sync::oneshot::channel();
  {
    let sender = std::sync::Mutex::new(Some(sender));
    let handler = RcBlock::new(
      move |_granted: objc2::runtime::Bool, error: *mut objc2_foundation::NSError| {
        if let Ok(mut slot) = sender.lock() {
          if let Some(sender) = slot.take() {
            let _ = sender.send(error.is_null());
          }
        }
      },
    );
    UNUserNotificationCenter::currentNotificationCenter()
      .requestAuthorizationWithOptions_completionHandler(
        UNAuthorizationOptions::Alert | UNAuthorizationOptions::Sound,
        &handler,
      );
  }
  if !tokio::time::timeout(std::time::Duration::from_secs(30), receiver)
    .await
    .map_err(|_| "系统没有及时返回通知授权结果。请稍后重试。".to_string())?
    .map_err(|error| format!("系统没有返回通知授权结果：{error}"))?
  {
    return Err("系统无法处理通知授权请求。请在系统设置中检查象外的通知权限。".into());
  }
  notification_permission().await
}

#[cfg(not(target_os = "macos"))]
pub(super) async fn request_notification_permission() -> Result<NotificationPermission, String> {
  Ok(NotificationPermission::Unavailable)
}

#[cfg(target_os = "macos")]
fn platform_entry_matches(_app: &AppHandle) -> Result<bool, String> {
  Ok(true)
}

#[cfg(target_os = "macos")]
fn repair_platform_entry(_app: &AppHandle) -> Result<(), String> {
  Ok(())
}

#[cfg(target_os = "windows")]
fn platform_entry_matches(app: &AppHandle) -> Result<bool, String> {
  use winreg::enums::{HKEY_CURRENT_USER, KEY_READ};
  use winreg::RegKey;
  let key = RegKey::predef(HKEY_CURRENT_USER)
    .open_subkey_with_flags("Software\\Microsoft\\Windows\\CurrentVersion\\Run", KEY_READ)
    .map_err(|error| error.to_string())?;
  let actual: String = key
    .get_value(&app.package_info().name)
    .map_err(|error| error.to_string())?;
  Ok(actual == windows_command(&std::env::current_exe().map_err(|error| error.to_string())?))
}

#[cfg(target_os = "windows")]
fn repair_platform_entry(app: &AppHandle) -> Result<(), String> {
  use winreg::enums::{HKEY_CURRENT_USER, KEY_SET_VALUE};
  use winreg::RegKey;
  let key = RegKey::predef(HKEY_CURRENT_USER)
    .open_subkey_with_flags("Software\\Microsoft\\Windows\\CurrentVersion\\Run", KEY_SET_VALUE)
    .map_err(|error| error.to_string())?;
  key
    .set_value(
      &app.package_info().name,
      &windows_command(&std::env::current_exe().map_err(|error| error.to_string())?),
    )
    .map_err(|error| error.to_string())
}

#[cfg(target_os = "linux")]
fn platform_entry_matches(app: &AppHandle) -> Result<bool, String> {
  let actual = std::fs::read_to_string(linux_entry_path(app)).map_err(|error| error.to_string())?;
  Ok(actual == linux_entry(app)?)
}

#[cfg(target_os = "linux")]
fn repair_platform_entry(app: &AppHandle) -> Result<(), String> {
  std::fs::write(linux_entry_path(app), linux_entry(app)?).map_err(|error| error.to_string())
}

#[cfg(target_os = "linux")]
fn linux_entry_path(app: &AppHandle) -> std::path::PathBuf {
  dirs::home_dir()
    .unwrap_or_else(|| std::path::PathBuf::from("."))
    .join(".config")
    .join("autostart")
    .join(format!("{}.desktop", app.package_info().name))
}

#[cfg(target_os = "linux")]
fn linux_entry(app: &AppHandle) -> Result<String, String> {
  let executable = std::env::var_os("APPIMAGE")
    .map(std::path::PathBuf::from)
    .unwrap_or(std::env::current_exe().map_err(|error| error.to_string())?);
  Ok(format!(
    "[Desktop Entry]\nType=Application\nVersion=1.0\nName={}\nComment={} startup script\nExec={} --background\nStartupNotify=false\nTerminal=false",
    app.package_info().name,
    app.package_info().name,
    desktop_entry_quote(&executable.to_string_lossy()),
  ))
}

#[cfg(any(target_os = "windows", test))]
fn windows_command(executable: &std::path::Path) -> String {
  format!("\"{}\" --background", executable.display())
}

#[cfg(any(target_os = "linux", test))]
fn desktop_entry_quote(value: &str) -> String {
  let escaped = value
    .replace('\\', "\\\\")
    .replace('"', "\\\"")
    .replace('`', "\\`")
    .replace('$', "\\$");
  format!("\"{escaped}\"")
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn windows_启动命令为可执行路径加引号() {
    assert_eq!(
      windows_command(std::path::Path::new(r"C:\Program Files\象外\topos.exe")),
      r#""C:\Program Files\象外\topos.exe" --background"#,
    );
  }

  #[test]
  fn desktop_entry_路径按规范转义并加引号() {
    assert_eq!(
      desktop_entry_quote(r#"/opt/My App/$latest/"topos""#),
      r#""/opt/My App/\$latest/\"topos\"""#,
    );
  }

  #[test]
  fn 权限状态对外使用稳定词汇() {
    assert_eq!(NotificationPermission::Granted.key(), "granted");
    assert_eq!(NotificationPermission::Denied.key(), "denied");
    assert_eq!(NotificationPermission::Default.key(), "default");
    assert_eq!(NotificationPermission::Unavailable.key(), "unavailable");
  }

  #[test]
  fn 通知投递按平台权限模型裁决() {
    assert!(delivery_allowed_for(NotificationPermission::Granted, true));
    assert!(!delivery_allowed_for(NotificationPermission::Default, true));
    assert!(!delivery_allowed_for(NotificationPermission::Denied, true));
    assert!(delivery_allowed_for(NotificationPermission::Unavailable, false));
  }

  #[test]
  fn 自启平台修复失败时撤销已经启用的登录项() {
    let enabled = std::cell::Cell::new(false);
    let result = enable_autostart_transaction(
      || {
        enabled.set(true);
        Ok(())
      },
      || Err("REPAIR_FAILED".into()),
      || {
        enabled.set(false);
        Ok(())
      },
    );
    assert!(result.is_err());
    assert!(!enabled.get());
  }
}

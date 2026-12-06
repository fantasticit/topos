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

/// macOS 的权限查询与任务投递共用同一通知中心，只有已授权时提交。
#[cfg(any(target_os = "macos", test))]
pub(super) fn notification_delivery_allowed(permission: NotificationPermission) -> bool {
  permission == NotificationPermission::Granted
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

/// 这个进程是不是从正规的 `.app/Contents/MacOS` 目录启动，且有 bundle identifier。
///
/// `UNUserNotificationCenter` 要求调用方跑在正规的 `.app` 里：没有 bundle identifier 时，
/// `currentNotificationCenter` 抛 `NSException`——而 Rust **不捕获 ObjC 异常**，
/// 整个进程当场终止。`tauri dev` 跑的正是裸二进制，于是开发模式下窗口一起来就崩，
/// 崩在一条与通知毫无关系的启动查询上（`desktop_system_state`）。
///
/// 所以查询之前先问这一句：问不到 identifier 就当作「这个环境没有通知能力」，
/// 走 `Unavailable` 那一档——那是这个枚举本来就有的降级值。
#[cfg(target_os = "macos")]
fn has_bundle_identifier() -> bool {
  use objc2_foundation::NSBundle;

  std::env::current_exe()
    .is_ok_and(|path| is_packaged_macos_executable(&path))
    && NSBundle::mainBundle().bundleIdentifier().is_some()
}

#[cfg(any(target_os = "macos", test))]
fn is_packaged_macos_executable(path: &std::path::Path) -> bool {
  let Some(macos_directory) = path.parent() else {
    return false;
  };
  let Some(contents_directory) = macos_directory.parent() else {
    return false;
  };
  let Some(app_directory) = contents_directory.parent() else {
    return false;
  };
  macos_directory.file_name().is_some_and(|name| name == "MacOS")
    && contents_directory
      .file_name()
      .is_some_and(|name| name == "Contents")
    && app_directory.extension().is_some_and(|extension| extension == "app")
}

#[cfg(target_os = "macos")]
pub(super) async fn notification_permission() -> Result<NotificationPermission, String> {
  use block2::RcBlock;
  use objc2_user_notifications::{UNAuthorizationStatus, UNUserNotificationCenter};

  if !has_bundle_identifier() {
    return Ok(NotificationPermission::Unavailable);
  }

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

  // 与查询那条同一个前提：没有 bundle identifier 时申请授权同样会抛 NSException。
  if !has_bundle_identifier() {
    return Ok(NotificationPermission::Unavailable);
  }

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
    return Err("系统无法处理通知授权请求。请在系统设置中检查梅莉的通知权限。".into());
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
  let path = linux_entry_path(app);
  // 目录可能一个都还没有：这台机器上从来没有别的程序登记过自启项。
  if let Some(parent) = path.parent() {
    std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
  }
  std::fs::write(path, linux_entry(app)?).map_err(|error| error.to_string())
}

/**
 * **必须与 `tauri-plugin-autostart` 写的是同一个文件。**
 *
 * 那个插件（auto-launch）走的是 `dirs::config_dir()`，而它尊重 `$XDG_CONFIG_HOME`。
 * 这里从前写死 `home_dir()/.config/autostart`：只要用户把 `XDG_CONFIG_HOME` 指到别处，
 * `manager.enable()` 写一个文件、这里读写另一个，`platform_entry_matches` 的
 * `read_to_string` 便失败 → `autostart_enabled` 返回 `Err` → `desktop_system_state`
 * 整个拒绝 → **「通用」页落入错误态，两个开关都不再反映真实状态**。
 */
#[cfg(target_os = "linux")]
fn linux_entry_path(app: &AppHandle) -> std::path::PathBuf {
  dirs::config_dir()
    .unwrap_or_else(|| std::path::PathBuf::from("."))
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
      windows_command(std::path::Path::new(r"C:\Program Files\梅莉\topos.exe")),
      r#""C:\Program Files\梅莉\topos.exe" --background"#,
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
  fn 只有_app_包内的可执行文件才能调用系统通知中心() {
    assert!(!is_packaged_macos_executable(std::path::Path::new(
      "/workspace/target/debug/topos-desktop",
    )));
    assert!(is_packaged_macos_executable(std::path::Path::new(
      "/Applications/梅莉.app/Contents/MacOS/topos-desktop",
    )));
  }

  #[test]
  fn macos_只有系统已授权才提交任务通知() {
    assert!(notification_delivery_allowed(NotificationPermission::Granted));
    assert!(!notification_delivery_allowed(NotificationPermission::Default));
    assert!(!notification_delivery_allowed(NotificationPermission::Unavailable));
    assert!(!notification_delivery_allowed(NotificationPermission::Denied));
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

/// 固定目标，页面无法传入任意系统协议或命令。
pub(super) fn open_notification_settings(app: &AppHandle) -> Result<(), String> {
  #[cfg(target_os = "macos")]
  let target = "x-apple.systempreferences:com.apple.Notifications-Settings.extension";
  #[cfg(target_os = "windows")]
  let target = "ms-settings:notifications";
  #[cfg(any(target_os = "macos", target_os = "windows"))]
  {
    tauri_plugin_opener::OpenerExt::opener(app)
      .open_url(target, None::<&str>)
      .map_err(|_| "无法打开系统通知设置，请从系统设置中打开通知。".to_string())
  }
  #[cfg(not(any(target_os = "macos", target_os = "windows")))]
  {
    let _ = app;
    Err("请在系统设置中打开应用通知权限。".to_string())
  }
}

/// 系统隐私设置的固定几页；页面只能传节名，传不进任意系统协议。未知节名与不支持的平台都拒绝。
pub(super) fn system_settings_target(section: &str) -> Option<&'static str> {
  match section {
    #[cfg(target_os = "macos")]
    "microphone" => Some("x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone"),
    #[cfg(target_os = "windows")]
    "microphone" => Some("ms-settings:privacy-microphone"),
    _ => None,
  }
}

pub(super) fn open_system_settings(app: &AppHandle, section: &str) -> Result<(), String> {
  let target = system_settings_target(section).ok_or("SYSTEM_SETTINGS_UNAVAILABLE")?;
  tauri_plugin_opener::OpenerExt::opener(app)
    .open_url(target, None::<&str>)
    .map_err(|_| "SYSTEM_SETTINGS_UNAVAILABLE".to_string())
}

#[cfg(test)]
mod system_settings_tests {
  use super::system_settings_target;

  #[test]
  fn 只认固定节名() {
    assert!(system_settings_target("x-apple.systempreferences:").is_none());
    assert!(system_settings_target("").is_none());
    #[cfg(any(target_os = "macos", target_os = "windows"))]
    assert!(system_settings_target("microphone").is_some());
  }
}

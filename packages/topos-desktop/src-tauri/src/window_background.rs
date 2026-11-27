//! 建窗底色：**窗口出现那一刻露出来的颜色，按用户的外观偏好取。**
//!
//! ## 它治的是什么
//!
//! Windows 窗口是实色（topos-windows-solid-sidebar），窗口出现到 WebView 画出第一帧之间露出来的是
//! 窗口底色。它从前是配置里的定值亮色档，暗色档用户每次启动都先见一帧浅色（`topos-first-paint`
//! 的已知口子「第一层只治了一半」）。用户 2026-10-30 裁决：壳建窗时按外观偏好取底色。
//!
//! ## 偏好从哪里来、谁优先
//!
//! 真相是宿主的 `<数据根>/desktop/config.json` 里的 `appearance`（`@topos/host` 的 `desktop-config.ts`）：
//! 界面每次切换配色都经宿主写回这里，它在 WebView 之外，壳在建窗前读得到。口径与首帧预涂
//! （`topos-app/public/first-paint.js`）和界面同步（`appearance-sync.ts`）一致：
//!
//!  1. `schemePreference` 是 `light` / `dark` → 就是它；是 `system` → 跟随系统；
//!  2. 没有 `schemePreference` 但有 `scheme`（只记了配色档的旧配置）→ 那一档就是用户的选择；
//!  3. 文件不在、读不出、坏了、取值不认识 → 当作没选过，跟随系统；
//!  4. 系统外观也读不到 → 亮色档，也就是改动前的定值。
//!
//! 首帧预涂读的 `localStorage` 在 WebView 的数据目录里，壳读不到，也不该读：那一份只是上一次的
//! 绘制结果，盘上这一份才是真相。
//!
//! ## 字面量
//!
//! 两个色值是 `palette.generated.css`（由 `theme-palette.json` 生成）两档 `--background` 的抄本。
//! Rust 侧拿不到 CSS，所以必须有字面量；`test/window-background.test.ts` 逐档对账。

use std::path::Path;

use tauri::window::Color;

/// 亮色档 `--background`（`240 6% 95%`）。
pub const WINDOW_BACKGROUND_LIGHT: &str = "#F7F8F4";
/// 暗色档 `--background`（`0 0% 0%`）。
pub const WINDOW_BACKGROUND_DARK: &str = "#171D19";

/// 宿主桌面配置的位置。**与 `@topos/host` 的 `DESKTOP_CONFIG_DIRNAME` / `DESKTOP_CONFIG_FILENAME` 同一字面量**，
/// 由 `test/window-background.test.ts` 对账。
pub const DESKTOP_CONFIG_DIRNAME: &str = "desktop";
pub const DESKTOP_CONFIG_FILENAME: &str = "config.json";

/// 配色档。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Scheme {
  Light,
  Dark,
}

/// 用户在应用里明确选过的那一档；`None` 即跟随系统（含没选过、读不出）。
fn chosen_scheme(config: Option<&str>) -> Option<Scheme> {
  let parsed: serde_json::Value = serde_json::from_str(config?).ok()?;
  let appearance = parsed.get("appearance")?;
  let field = |name: &str| appearance.get(name).and_then(serde_json::Value::as_str);
  match field("schemePreference") {
    Some("light") => return Some(Scheme::Light),
    Some("dark") => return Some(Scheme::Dark),
    Some("system") => return None,
    _ => {}
  }
  match field("scheme") {
    Some("light") => Some(Scheme::Light),
    Some("dark") => Some(Scheme::Dark),
    _ => None,
  }
}

/// 由 `desktop/config.json` 原文与系统外观算出建窗底色。优先级见文件头。
pub fn window_background(config: Option<&str>, system: Option<Scheme>) -> Color {
  let scheme = chosen_scheme(config).or(system).unwrap_or(Scheme::Light);
  let hex = match scheme {
    Scheme::Light => WINDOW_BACKGROUND_LIGHT,
    Scheme::Dark => WINDOW_BACKGROUND_DARK,
  };
  color_of(hex).unwrap_or(Color(0xFF, 0xFF, 0xFF, 0xFF))
}

/// `#RRGGBB` → 不透明颜色。
pub fn color_of(hex: &str) -> Option<Color> {
  let digits = hex.strip_prefix('#')?;
  if digits.len() != 6 || !digits.is_ascii() {
    return None;
  }
  let channel = |at: usize| u8::from_str_radix(&digits[at..at + 2], 16).ok();
  Some(Color(channel(0)?, channel(2)?, channel(4)?, 0xFF))
}

/// 按数据根下那份桌面配置算建窗底色——壳建窗时调的就是这一个。
///
/// 数据根求不出、文件不在、读不出，一律当作没选过、跟随系统，不报错：打不开窗口比底色错一档糟得多。
pub fn background_for_data_root(data_root: Option<&Path>, system: Option<Scheme>) -> Color {
  let config = data_root.and_then(|root| {
    std::fs::read_to_string(root.join(DESKTOP_CONFIG_DIRNAME).join(DESKTOP_CONFIG_FILENAME)).ok()
  });
  window_background(config.as_deref(), system)
}

/// Windows 的系统外观：`HKCU\...\Themes\Personalize` 的 `AppsUseLightTheme`，0 为暗。
///
/// 这是「设置 → 个性化 → 颜色」里「应用模式」那一格（任务栏那一格是 `SystemUsesLightTheme`，不读）。
/// 读不到（键不在、值不是 DWORD）就是 `None`，由调用方退到亮色档。
#[cfg(target_os = "windows")]
pub fn system_scheme() -> Option<Scheme> {
  use winreg::enums::{HKEY_CURRENT_USER, KEY_READ};
  use winreg::RegKey;
  let key = RegKey::predef(HKEY_CURRENT_USER)
    .open_subkey_with_flags(
      "Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize",
      KEY_READ,
    )
    .ok()?;
  let light: u32 = key.get_value("AppsUseLightTheme").ok()?;
  Some(if light == 0 { Scheme::Dark } else { Scheme::Light })
}

/// macOS 从系统偏好读外观；不支持读取的平台明确返回未知，由底色算法回退。
#[cfg(target_os = "macos")]
pub fn system_scheme() -> Option<Scheme> {
  use objc2::{class, msg_send, runtime::AnyObject};
  use objc2_foundation::NSString;
  unsafe {
    let defaults: *mut AnyObject = msg_send![class!(NSUserDefaults), standardUserDefaults];
    if defaults.is_null() { return None; }
    let key = NSString::from_str("AppleInterfaceStyle");
    let value: *mut AnyObject = msg_send![defaults, stringForKey: &*key];
    if value.is_null() { return Some(Scheme::Light); }
    let dark = NSString::from_str("Dark");
    let is_dark: objc2::runtime::Bool = msg_send![value, isEqualToString: &*dark];
    Some(if is_dark.as_bool() { Scheme::Dark } else { Scheme::Light })
  }
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
pub fn system_scheme() -> Option<Scheme> { None }

#[cfg(test)]
mod tests {
  use super::*;
  #[test]
  fn explicit_scheme_takes_precedence_and_system_remains_unspecified() {
    assert_eq!(chosen_scheme(Some(r#"{"appearance":{"schemePreference":"dark","scheme":"light"}}"#)), Some(Scheme::Dark));
    assert_eq!(chosen_scheme(Some(r#"{"appearance":{"schemePreference":"system","scheme":"dark"}}"#)), None);
    assert_eq!(chosen_scheme(Some(r#"{"appearance":{"scheme":"dark"}}"#)), Some(Scheme::Dark));
    assert_eq!(chosen_scheme(None), None);
  }
}

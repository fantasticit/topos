//! Windows 侧栏材质（`openspec/changes/topos-windows-mica-sidebar`）。
//!
//! 判定部分是**平台无关的纯函数**，在 macOS 上也编译、也跑 `cargo test`；真正碰窗口的
//! 安装与跟随主题只在 Windows 上编译。

use tauri::window::Color;
use tauri::Theme;

/// Windows 11 的第一个正式版 build。
pub const MICA_MIN_BUILD: u32 = 22000;

/// 主窗口用什么底。**只有两档**：Windows 10 不接 Acrylic（拖动、缩放卡顿），宁可实色。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WindowsBackdrop {
  Mica,
  Solid,
}

impl WindowsBackdrop {
  pub fn for_build(build: u32) -> Self {
    if build >= MICA_MIN_BUILD {
      Self::Mica
    } else {
      Self::Solid
    }
  }

  /// 透明窗口只给 Mica。实色档必须建成不透明窗口：透明窗口没有背景材质时会把桌面直接露出来。
  pub fn needs_transparent_window(self) -> bool {
    self == Self::Mica
  }
}

/// Mica 安装失败时网页层回退的底色：取配置里的窗口底色，**强制不透明**。
pub fn solid_fallback(configured: Option<Color>) -> Color {
  let Color(red, green, blue, _) = configured.unwrap_or(Color(0xFF, 0xFF, 0xFF, 0xFF));
  Color(red, green, blue, 0xFF)
}

/// 主题偏好 → `apply_mica` 的明暗参数。跟随系统时给 `None`，交给系统。
pub fn mica_dark_of(theme: Option<Theme>) -> Option<bool> {
  theme.map(|theme| theme == Theme::Dark)
}

/*
 * 以下只在 Windows 上编译。没有 Windows 真机：这几段**只通过了交叉类型检查**
 * （`cargo xwin check --target x86_64-pc-windows-msvc`），行为待真机验收。
 */

#[cfg(target_os = "windows")]
fn current_backdrop() -> WindowsBackdrop {
  WindowsBackdrop::for_build(windows_version::OsVersion::current().build)
}

#[cfg(target_os = "windows")]
fn main_window_config(app: &tauri::App) -> Option<&tauri::utils::config::WindowConfig> {
  app.config().app.windows.iter().find(|one| one.label == "main")
}

/// 按系统 build 建主窗口（`tauri.windows.conf.json` 里它是 `create: false`）。
///
/// **透明与否必须在建窗时定**，事后改不了。写死在配置里的话，Windows 10 也会拿到一个
/// 透明窗口，而它没有背景材质，WebView 就绪前、缩放边缘都会把桌面露出来。所以配置保持
/// 不透明的实色窗口，只有判为 Mica 时才在这里打开透明。
#[cfg(target_os = "windows")]
pub fn create_main_window(app: &tauri::App) -> tauri::Result<()> {
  let Some(config) = main_window_config(app) else {
    return Ok(());
  };
  tauri::WebviewWindowBuilder::from_config(app.handle(), config)?
    .transparent(current_backdrop().needs_transparent_window())
    .build()?;
  Ok(())
}

/// 安装 Mica；成功才返回 true（能力位）。失败时把网页层设回实色，不留一个透明窗口。
///
/// 已知口子：`apply_mica` 不回报 `DwmSetWindowAttribute` 的 HRESULT，build 够就返回 Ok。
#[cfg(target_os = "windows")]
pub fn install(app: &tauri::App) -> bool {
  use tauri::Manager;

  if current_backdrop() != WindowsBackdrop::Mica {
    return false;
  }
  let Some(window) = app.get_webview_window("main") else {
    return false;
  };
  match window_vibrancy::apply_mica(&window, None) {
    Ok(()) => true,
    Err(error) => {
      eprintln!("Windows 侧栏材质安装失败：{error}");
      let fallback = solid_fallback(main_window_config(app).and_then(|one| one.background_color));
      if let Err(error) = window.set_background_color(Some(fallback)) {
        eprintln!("Windows 窗口回退实色失败：{error}");
      }
      false
    }
  }
}

/// 主题偏好变了之后让 Mica 的明暗跟上。排在 `set_theme` 之后上主线程，二者同走事件循环，先后不乱。
#[cfg(target_os = "windows")]
pub fn follow_theme(window: &tauri::WebviewWindow, theme: Option<Theme>) -> Result<(), String> {
  let target = window.clone();
  window
    .run_on_main_thread(move || {
      if let Err(error) = window_vibrancy::apply_mica(&target, mica_dark_of(theme)) {
        eprintln!("Windows 侧栏材质跟随主题失败：{error}");
      }
    })
    .map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn windows_10_and_earlier_builds_stay_solid() {
    // 19045 = Windows 10 22H2，最后一个 Windows 10 版本；21999 是阈值前一格。
    for build in [10240, 17763, 19041, 19045, 21999] {
      assert_eq!(WindowsBackdrop::for_build(build), WindowsBackdrop::Solid, "build {build}");
    }
  }

  #[test]
  fn windows_11_builds_get_mica() {
    for build in [MICA_MIN_BUILD, 22621, 22631, 26100] {
      assert_eq!(WindowsBackdrop::for_build(build), WindowsBackdrop::Mica, "build {build}");
    }
  }

  #[test]
  fn only_mica_gets_a_transparent_window() {
    assert!(WindowsBackdrop::Mica.needs_transparent_window());
    assert!(!WindowsBackdrop::Solid.needs_transparent_window());
    for build in [19045, 21999, 22000, 26100] {
      let backdrop = WindowsBackdrop::for_build(build);
      assert_eq!(backdrop.needs_transparent_window(), backdrop == WindowsBackdrop::Mica);
    }
  }

  #[test]
  fn fallback_is_always_opaque() {
    assert_eq!(solid_fallback(Some(Color(0xF1, 0xF1, 0xF3, 0xFF))), Color(0xF1, 0xF1, 0xF3, 0xFF));
    // 配置被改成半透明 / 全透明也不许透过去：回退的意义就是不露桌面。
    assert_eq!(solid_fallback(Some(Color(0xF1, 0xF1, 0xF3, 0x00))).3, 0xFF);
    assert_eq!(solid_fallback(None).3, 0xFF);
  }

  #[test]
  fn mica_follows_the_theme_preference() {
    assert_eq!(mica_dark_of(Some(Theme::Light)), Some(false));
    assert_eq!(mica_dark_of(Some(Theme::Dark)), Some(true));
    assert_eq!(mica_dark_of(None), None);
  }
}

//! 程序坞角标（macOS）与任务栏覆盖图标（Windows）：有几条任务跑完或在等确认、用户还没去看
//! （U18）。数字由主窗口页面算好交过来，壳只负责画到系统上；计数为 0 即撤掉。
//!
//! Windows 的任务栏覆盖图标是一张小图，系统不替应用画数字；这里画一个实心圆点表示「有」，
//! 不画数字（数字字形要随 DPI 栅格化，为一个提示标记引一套字体渲染不值当）。

use tauri::{AppHandle, Manager};

pub(super) fn set(app: &AppHandle, count: u32) -> Result<(), String> {
  let window = app.get_webview_window("main").ok_or("主窗口不可用。")?;
  #[cfg(target_os = "windows")]
  {
    let icon = (count > 0).then(|| tauri::image::Image::new_owned(dot_pixels(), DOT_SIZE, DOT_SIZE));
    window.set_overlay_icon(icon).map_err(|error| error.to_string())
  }
  #[cfg(not(target_os = "windows"))]
  {
    window.set_badge_count(badge_value(count)).map_err(|error| error.to_string())
  }
}

/// 角标数值：0 即撤掉（`None`），其余原样。
#[cfg_attr(target_os = "windows", allow(dead_code))]
fn badge_value(count: u32) -> Option<i64> {
  (count > 0).then(|| i64::from(count))
}

#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
const DOT_SIZE: u32 = 16;
/// 与系统通知角标同一种警示红（Windows 任务栏不随界面的亮暗配色变化，系统徽标也是这一档）。
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
const DOT_RGB: [u8; 3] = [0xD9, 0x30, 0x25];

/// 覆盖图标的像素：16×16 RGBA，圆内实色、圆外透明。
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
fn dot_pixels() -> Vec<u8> {
  let size = DOT_SIZE as i32;
  let radius = size / 2;
  let mut pixels = Vec::with_capacity((DOT_SIZE * DOT_SIZE * 4) as usize);
  for y in 0..size {
    for x in 0..size {
      let (dx, dy) = (2 * x + 1 - size, 2 * y + 1 - size);
      let inside = dx * dx + dy * dy <= (2 * radius) * (2 * radius);
      let [r, g, b] = DOT_RGB;
      pixels.extend_from_slice(&[r, g, b, if inside { 0xFF } else { 0 }]);
    }
  }
  pixels
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn 计数为零撤掉角标_其余原样显示() {
    assert_eq!(badge_value(0), None);
    assert_eq!(badge_value(1), Some(1));
    assert_eq!(badge_value(12), Some(12));
  }

  #[test]
  fn 覆盖图标是一张圆点_中心不透明_四角透明() {
    let pixels = dot_pixels();
    assert_eq!(pixels.len(), (DOT_SIZE * DOT_SIZE * 4) as usize);
    let alpha = |x: u32, y: u32| pixels[((y * DOT_SIZE + x) * 4 + 3) as usize];
    assert_eq!(alpha(8, 8), 0xFF);
    assert_eq!(alpha(0, 0), 0);
    assert_eq!(alpha(DOT_SIZE - 1, DOT_SIZE - 1), 0);
  }
}

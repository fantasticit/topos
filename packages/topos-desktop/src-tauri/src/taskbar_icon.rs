use tauri::{image::Image, Theme};

#[cfg(target_os = "windows")]
use std::sync::OnceLock;
#[cfg(target_os = "windows")]
use windows::Win32::{
  Foundation::{HWND, LPARAM, WPARAM},
  Graphics::Gdi::{
    CreateDIBSection, DeleteObject, BITMAPINFO, BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS, HBITMAP,
    RGBQUAD,
  },
  UI::WindowsAndMessaging::{CreateIconIndirect, SendMessageW, ICONINFO, ICON_BIG, WM_SETICON},
};

const LIGHT_ICON: Image<'static> = tauri::include_image!("./icons/taskbar-icon-light.png");
const DARK_ICON: Image<'static> = tauri::include_image!("./icons/taskbar-icon-dark.png");

pub(super) fn image_for_theme(theme: Theme) -> Image<'static> {
  match theme {
    Theme::Dark => DARK_ICON.clone(),
    _ => LIGHT_ICON.clone(),
  }
}

const TASKBAR_ICON_MESSAGE: u32 = 0x0080;
const TASKBAR_ICON_SLOT: usize = 1;

fn theme_for_window(label: &str, theme: Theme) -> Option<Theme> {
  (label == "main").then_some(theme)
}

#[derive(Debug, PartialEq)]
struct IconPlanes {
  and_mask: Vec<u8>,
  bgra: Vec<u8>,
  mask_stride: usize,
}

fn premultiplied(channel: u8, alpha: u8) -> u8 {
  ((u16::from(channel) * u16::from(alpha) + 127) / 255) as u8
}

fn encode_icon(image: &Image<'_>) -> IconPlanes {
  let width = image.width() as usize;
  let height = image.height() as usize;
  let mask_stride = (width + 31) / 32 * 4;
  let mut and_mask = vec![0; mask_stride * height];
  let mut bgra = Vec::with_capacity(width * height * 4);
  for (index, pixel) in image.rgba().chunks_exact(4).enumerate() {
    let alpha = pixel[3];
    bgra.extend_from_slice(&[
      premultiplied(pixel[2], alpha),
      premultiplied(pixel[1], alpha),
      premultiplied(pixel[0], alpha),
      alpha,
    ]);
    if alpha == 0 {
      let x = index % width;
      let y = index / width;
      and_mask[y * mask_stride + x / 8] |= 0x80 >> (x % 8);
    }
  }
  IconPlanes {
    and_mask,
    bgra,
    mask_stride,
  }
}

#[derive(Debug, PartialEq)]
struct TaskbarMessage {
  icon: isize,
  message: u32,
  slot: usize,
}

fn taskbar_message(icon: isize) -> TaskbarMessage {
  TaskbarMessage {
    icon,
    message: TASKBAR_ICON_MESSAGE,
    slot: TASKBAR_ICON_SLOT,
  }
}

#[cfg(target_os = "windows")]
const _: () = {
  assert!(TASKBAR_ICON_MESSAGE == WM_SETICON);
  assert!(TASKBAR_ICON_SLOT == ICON_BIG as usize);
};

#[cfg(target_os = "windows")]
// `WM_SETICON` 不复制 HICON，窗口活着时句柄就必须一直有效；两个 OnceLock 因此刻意把
// 亮、暗句柄各保留到进程结束，届时由操作系统统一回收这两个进程级 GDI 对象。
struct NativeIcon(isize);

#[cfg(target_os = "windows")]
struct OwnedBitmap(HBITMAP);

#[cfg(target_os = "windows")]
impl Drop for OwnedBitmap {
  fn drop(&mut self) {
    unsafe {
      let _ = DeleteObject(self.0.into());
    }
  }
}

#[cfg(target_os = "windows")]
#[repr(C)]
struct MaskBitmapInfo {
  header: BITMAPINFOHEADER,
  colors: [RGBQUAD; 2],
}

#[cfg(target_os = "windows")]
fn bitmap_header(width: u32, height: u32, bit_count: u16) -> BITMAPINFOHEADER {
  BITMAPINFOHEADER {
    biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
    biWidth: width as i32,
    biHeight: -(height as i32),
    biPlanes: 1,
    biBitCount: bit_count,
    biCompression: BI_RGB.0,
    ..Default::default()
  }
}

#[cfg(target_os = "windows")]
unsafe fn dib_section(info: *const BITMAPINFO, bytes: &[u8]) -> Result<OwnedBitmap, String> {
  let mut bits = std::ptr::null_mut();
  let bitmap = unsafe { CreateDIBSection(None, info, DIB_RGB_COLORS, &mut bits, None, 0) }
    .map_err(|error| error.to_string())?;
  if bits.is_null() {
    unsafe {
      let _ = DeleteObject(bitmap.into());
    }
    return Err("CreateDIBSection 未返回像素缓冲区".into());
  }
  unsafe {
    std::ptr::copy_nonoverlapping(bytes.as_ptr(), bits.cast(), bytes.len());
  }
  Ok(OwnedBitmap(bitmap))
}

#[cfg(target_os = "windows")]
fn create_native_icon(image: Image<'static>) -> Result<NativeIcon, String> {
  let planes = encode_icon(&image);
  let color_info = BITMAPINFO {
    bmiHeader: bitmap_header(image.width(), image.height(), 32),
    ..Default::default()
  };
  let mask_info = MaskBitmapInfo {
    header: bitmap_header(image.width(), image.height(), 1),
    colors: [
      RGBQUAD::default(),
      RGBQUAD {
        rgbBlue: 255,
        rgbGreen: 255,
        rgbRed: 255,
        rgbReserved: 0,
      },
    ],
  };
  unsafe {
    let color = dib_section(&color_info, &planes.bgra)?;
    let mask = dib_section(
      &mask_info as *const MaskBitmapInfo as *const BITMAPINFO,
      &planes.and_mask,
    )?;
    let info = ICONINFO {
      fIcon: true.into(),
      hbmColor: color.0,
      hbmMask: mask.0,
      ..Default::default()
    };
    CreateIconIndirect(&info)
      .map(|icon| NativeIcon(icon.0 as isize))
      .map_err(|error| error.to_string())
  }
}

#[cfg(target_os = "windows")]
fn native_icon_for_theme(theme: Theme) -> tauri::Result<&'static NativeIcon> {
  static LIGHT: OnceLock<Result<NativeIcon, String>> = OnceLock::new();
  static DARK: OnceLock<Result<NativeIcon, String>> = OnceLock::new();
  let cache = match theme {
    Theme::Dark => &DARK,
    _ => &LIGHT,
  };
  let icon = cache.get_or_init(|| create_native_icon(image_for_theme(theme)));
  icon
    .as_ref()
    .map_err(|error| std::io::Error::other(error.clone()).into())
}

#[cfg(target_os = "windows")]
fn apply(hwnd: HWND, theme: Theme) -> tauri::Result<()> {
  let icon = native_icon_for_theme(theme)?;
  let message = taskbar_message(icon.0);
  unsafe {
    SendMessageW(
      hwnd,
      message.message,
      Some(WPARAM(message.slot)),
      Some(LPARAM(message.icon)),
    );
  }
  Ok(())
}

#[cfg(target_os = "windows")]
pub(super) fn install(window: &tauri::WebviewWindow, theme: Theme) -> tauri::Result<()> {
  apply(window.hwnd()?, theme)
}

#[cfg(target_os = "windows")]
pub(super) fn handle_window_event(window: &tauri::Window, event: &tauri::WindowEvent) {
  if let tauri::WindowEvent::ThemeChanged(theme) = event {
    let Some(theme) = theme_for_window(window.label(), *theme) else {
      return;
    };
    let result = window.hwnd().and_then(|hwnd| apply(hwnd, theme));
    if let Err(error) = result {
      eprintln!("[topos-desktop] 更新 Windows 任务栏图标失败：{error}");
    }
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  fn bounds(image: &Image<'_>, minimum_alpha: u8) -> (u32, u32, u32, u32) {
    let width = image.width();
    let mut left = width;
    let mut right = 0;
    let mut top = image.height();
    let mut bottom = 0;
    for (index, pixel) in image.rgba().chunks_exact(4).enumerate() {
      if pixel[3] < minimum_alpha {
        continue;
      }
      let x = index as u32 % width;
      let y = index as u32 / width;
      left = left.min(x);
      right = right.max(x);
      top = top.min(y);
      bottom = bottom.max(y);
    }
    (left, right, top, bottom)
  }

  #[test]
  fn windows任务栏图标按系统主题选择并保留安全区() {
    let light = image_for_theme(Theme::Light);
    let dark = image_for_theme(Theme::Dark);

    assert_eq!((light.width(), light.height()), (64, 64));
    assert_eq!((dark.width(), dark.height()), (64, 64));
    let light_ink = bounds(&light, 1);
    let dark_ink = bounds(&dark, 1);
    for (theme, ink) in [("亮色", light_ink), ("暗色", dark_ink)] {
      let ink_width = ink.1 - ink.0 + 1;
      assert!(
        (44..=48).contains(&ink_width),
        "{theme}图标折算到 32px 槽位后的完整有效墨迹宽度应为 22–24px，实际为 {}px",
        ink_width / 2
      );
    }
    for image in [&light, &dark] {
      let (left, right, top, bottom) = bounds(image, 1);
      assert!(
        left >= 4 && image.width() - 1 - right >= 4,
        "图标左右最外层抗锯齿像素没有保留至少 4px 安全区"
      );
      assert!(
        top >= 4 && image.height() - 1 - bottom >= 4,
        "图标上下最外层抗锯齿像素没有保留至少 4px 安全区"
      );
    }
    assert_ne!(light.rgba(), dark.rgba(), "亮暗主题不应继续共用低对比图标");
  }

  #[test]
  fn windows任务栏消息使用大图标槽位() {
    assert_eq!(
      taskbar_message(37),
      TaskbarMessage {
        icon: 37,
        message: 0x0080,
        slot: 1,
      }
    );
  }

  #[test]
  fn 只有主窗口响应任务栏主题变化() {
    assert_eq!(theme_for_window("main", Theme::Dark), Some(Theme::Dark));
    assert_eq!(theme_for_window("other-window", Theme::Dark), None);
  }

  #[test]
  fn rgba编码成预乘_bgra_与按位打包的透明掩码() {
    let image = Image::new_owned(vec![255, 0, 0, 0, 100, 50, 200, 128], 2, 1);
    assert_eq!(
      encode_icon(&image),
      IconPlanes {
        and_mask: vec![0x80, 0, 0, 0],
        bgra: vec![0, 0, 0, 0, 100, 25, 50, 128],
        mask_stride: 4,
      }
    );
  }
}

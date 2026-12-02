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
  UI::WindowsAndMessaging::{CreateIconIndirect, SendMessageW, ICONINFO, ICON_BIG, ICON_SMALL, WM_SETICON},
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

fn icon_messages(icon: isize) -> [TaskbarMessage; 2] {
  [taskbar_message(icon), TaskbarMessage { icon, message: TASKBAR_ICON_MESSAGE, slot: 0 }]
}
fn selection_index(id: &str, theme: Theme) -> usize {
  match id {
    "portrait" => 2, "cat" => 3, "wordmark" => 4, "monogram" => 5, "dark" => 6,
    _ => usize::from(theme == Theme::Dark),
  }
}

#[cfg(target_os = "windows")]
const _: () = {
  assert!(TASKBAR_ICON_MESSAGE == WM_SETICON);
  assert!(TASKBAR_ICON_SLOT == ICON_BIG as usize);
  assert!(ICON_SMALL == 0);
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
fn native_icon_for_selection(id: &str, theme: Theme) -> tauri::Result<&'static NativeIcon> {
  static CACHE: [OnceLock<Result<NativeIcon, String>>; 7] = [const { OnceLock::new() }; 7];
  let index = selection_index(id, theme);
  let image = match index {
    2 => tauri::include_image!("icons/variants/windows/portrait.png"),
    3 => tauri::include_image!("icons/variants/windows/cat.png"),
    4 => tauri::include_image!("icons/variants/windows/wordmark.png"),
    5 => tauri::include_image!("icons/variants/windows/monogram.png"),
    6 => tauri::include_image!("icons/variants/windows/dark.png"),
    _ => image_for_theme(theme),
  };
  CACHE[index].get_or_init(|| create_native_icon(image)).as_ref()
    .map_err(|error| std::io::Error::other(error.clone()).into())
}

#[cfg(target_os = "windows")]
fn apply(hwnd: HWND, id: &str, theme: Theme) -> tauri::Result<()> {
  let icon = native_icon_for_selection(id, theme)?;
  for message in icon_messages(icon.0) {
    unsafe { SendMessageW(hwnd, message.message, Some(WPARAM(message.slot)), Some(LPARAM(message.icon))); }
  }
  Ok(())
}

#[cfg(target_os = "windows")]
pub(super) fn install(window: &tauri::WebviewWindow, theme: Theme) -> tauri::Result<()> {
  apply(window.hwnd()?, crate::dock_icon::current_selection(), theme)
}

#[cfg(target_os = "windows")]
pub(super) fn handle_window_event(window: &tauri::Window, event: &tauri::WindowEvent) {
  if let tauri::WindowEvent::ThemeChanged(theme) = event {
    let Some(theme) = theme_for_window(window.label(), *theme) else {
      return;
    };
    let result = window.hwnd().and_then(|hwnd| apply(hwnd, crate::dock_icon::current_selection(), theme));
    if let Err(error) = result {
      eprintln!("[topos-desktop] 更新 Windows 任务栏图标失败：{error}");
    }
  }
}

/// 自定义资源固定；默认资源立即采用窗口当前主题。两种尺寸共用有效期覆盖进程的句柄。
#[cfg(target_os = "windows")]
pub(super) fn apply_selection(app: &tauri::AppHandle, id: &str) -> tauri::Result<()> {
  use tauri::Manager;
  for window in app.webview_windows().values() {
    apply(window.hwnd()?, id, window.theme()?)?;
  }
  Ok(())
}

#[cfg(test)]
mod tests {
  use super::*;
  #[test]
  fn 窗口与任务栏必须同时使用同一图标() {
    let messages = icon_messages(123);
    assert_eq!(messages.map(|message| message.slot), [1, 0]);
    assert!(icon_messages(123).iter().all(|message| message.icon == 123 && message.message == 0x80));
  }
  #[test]
  fn 自定义图标固定而默认图标跟随主题() {
    for id in ["portrait", "cat", "wordmark", "monogram", "dark"] {
      assert_eq!(selection_index(id, Theme::Light), selection_index(id, Theme::Dark));
    }
    assert_ne!(selection_index("default", Theme::Light), selection_index("default", Theme::Dark));
  }
}

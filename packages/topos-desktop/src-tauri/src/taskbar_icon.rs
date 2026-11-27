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
  if crate::dock_icon::has_custom_selection() { return; }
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

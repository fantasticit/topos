//! Windows 侧栏材质：先试 Windows 11 的公开 DWM 背景，再试 Windows 10 的 Acrylic。
//! 两条路径都检查系统调用的结果；失败时壳不报告可用，前端保持实底。
//!
//! **现行不调用**：用户 2026-10-30 裁决 Windows 全系侧栏实色（topos-windows-solid-sidebar），
//! `lib.rs` 的 `sidebar_material_for` 对 Windows 判实色，壳在进入本模块之前就返回。保留它作回退路径。

use std::ffi::c_void;
use windows::{
  core::{s, BOOL},
  Win32::{
    Foundation::HWND,
    Graphics::Dwm::{
      DwmGetWindowAttribute, DwmSetWindowAttribute, DWM_SYSTEMBACKDROP_TYPE,
      DWMSBT_TRANSIENTWINDOW, DWMWA_SYSTEMBACKDROP_TYPE,
    },
    System::LibraryLoader::{GetModuleHandleA, GetProcAddress},
  },
};

#[repr(C)]
struct AccentPolicy {
  state: u32,
  flags: u32,
  gradient_color: u32,
  animation_id: u32,
}

#[repr(C)]
struct WindowCompositionAttributeData {
  attribute: u32,
  data: *mut c_void,
  size: usize,
}

type SetWindowCompositionAttribute =
  unsafe extern "system" fn(HWND, *mut WindowCompositionAttributeData) -> BOOL;

fn system_backdrop(hwnd: HWND) -> Result<(), String> {
  let backdrop = DWMSBT_TRANSIENTWINDOW;
  let size = std::mem::size_of_val(&backdrop) as u32;
  unsafe {
    DwmSetWindowAttribute(
      hwnd,
      DWMWA_SYSTEMBACKDROP_TYPE,
      &backdrop as *const _ as *const c_void,
      size,
    )
  }
  .map_err(|error| error.to_string())?;
  let mut actual = DWM_SYSTEMBACKDROP_TYPE::default();
  unsafe {
    DwmGetWindowAttribute(
      hwnd,
      DWMWA_SYSTEMBACKDROP_TYPE,
      &mut actual as *mut _ as *mut c_void,
      size,
    )
  }
  .map_err(|error| error.to_string())?;
  if actual == backdrop {
    Ok(())
  } else {
    Err(format!("系统没有保留请求的背景材质：{}", actual.0))
  }
}

fn legacy_acrylic(hwnd: HWND) -> Result<(), String> {
  let module = unsafe { GetModuleHandleA(s!("user32.dll")) }.map_err(|error| error.to_string())?;
  let proc = unsafe { GetProcAddress(module, s!("SetWindowCompositionAttribute")) }
    .ok_or("系统没有提供 Acrylic 接口")?;
  let apply: SetWindowCompositionAttribute = unsafe { std::mem::transmute(proc) };
  let mut policy = AccentPolicy {
    state: 4, // ACCENT_ENABLE_ACRYLICBLURBEHIND
    flags: 0,
    gradient_color: 0x01F3F1F1, // ARGB；Acrylic 要求 alpha 非零，界面另有侧栏着色。
    animation_id: 0,
  };
  let mut data = WindowCompositionAttributeData {
    attribute: 0x13, // WCA_ACCENT_POLICY
    data: &mut policy as *mut _ as *mut c_void,
    size: std::mem::size_of_val(&policy),
  };
  unsafe { apply(hwnd, &mut data) }
    .ok()
    .map_err(|error| error.to_string())
}

pub(super) fn install(window: &tauri::WebviewWindow) -> Result<(), String> {
  let hwnd = window.hwnd().map_err(|error| error.to_string())?;
  system_backdrop(hwnd).or_else(|dwm_error| {
    legacy_acrylic(hwnd).map_err(|acrylic_error| {
      format!("DWM 背景不可用：{dwm_error}；Acrylic 不可用：{acrylic_error}")
    })
  })
}

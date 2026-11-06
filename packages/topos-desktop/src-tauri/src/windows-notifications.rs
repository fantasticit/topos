//! 免安装版也需要带 AppUserModelID 的开始菜单入口，才能显示原有通知通道的横幅。
use std::path::{Path, PathBuf};
use windows::core::{Interface, BSTR, HSTRING};
use windows::Win32::Storage::EnhancedStorage::PKEY_AppUserModel_ID;
use windows::Win32::System::Com::StructuredStorage::PROPVARIANT;
use windows::Win32::System::Com::{
  CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, IPersistFile,
  CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED, STGM_READWRITE,
};
use windows::Win32::System::Variant::VT_LPWSTR;
use windows::Win32::UI::Shell::PropertiesSystem::IPropertyStore;
use windows::Win32::UI::Shell::{
  FOLDERID_Programs, IShellLinkW, SHGetKnownFolderPath, SHStrDupW, ShellLink, KF_FLAG_DEFAULT,
};

pub(super) fn initialize(app: &tauri::AppHandle) {
  // 开发构建不改写用户正在使用的发行版入口。
  if cfg!(debug_assertions) {
    return;
  }
  let result = (|| {
    let executable = std::env::current_exe().map_err(|error| error.to_string())?;
    let name = app.config().product_name.as_deref().unwrap_or("Topos");
    let shortcut = programs_directory()?.join(format!("{name}.lnk"));
    ensure_shortcut(&shortcut, &executable, &app.config().identifier)
  })();
  if let Err(error) = result {
    super::log_line(app, &format!("[通知] 准备系统通知身份失败：{error}"));
  }
}

fn programs_directory() -> Result<PathBuf, String> {
  unsafe {
    let directory = SHGetKnownFolderPath(&FOLDERID_Programs, KF_FLAG_DEFAULT, None)
      .map_err(|error| error.to_string())?;
    let path = directory.to_string().map(PathBuf::from);
    CoTaskMemFree(Some(directory.0.cast()));
    path.map_err(|error| error.to_string())
  }
}

fn ensure_shortcut(shortcut: &Path, executable: &Path, app_id: &str) -> Result<bool, String> {
  let shortcut = shortcut.to_owned();
  let executable = executable.to_owned();
  let app_id = app_id.to_owned();
  // 独立 STA 避免与 WebView 已选定的 COM apartment 模式冲突。
  std::thread::spawn(move || unsafe {
    CoInitializeEx(None, COINIT_APARTMENTTHREADED)
      .ok()
      .map_err(|error| error.to_string())?;
    let result = write_shortcut(&shortcut, &executable, &app_id);
    CoUninitialize();
    result
  })
  .join()
  .map_err(|_| "通知身份初始化线程异常退出".to_string())?
}

unsafe fn shortcut_target(link: &IShellLinkW) -> windows::core::Result<PathBuf> {
  let mut path = [0u16; 32768];
  link.GetPath(&mut path, std::ptr::null_mut(), 0)?;
  let len = path.iter().position(|c| *c == 0).unwrap_or(path.len());
  Ok(PathBuf::from(String::from_utf16_lossy(&path[..len])))
}

unsafe fn write_shortcut(shortcut: &Path, executable: &Path, app_id: &str) -> Result<bool, String> {
  write_shortcut_com(shortcut, executable, app_id).map_err(|error| error.to_string())
}

unsafe fn write_shortcut_com(
  shortcut: &Path,
  executable: &Path,
  app_id: &str,
) -> windows::core::Result<bool> {
  let link: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER)?;
  let persist: IPersistFile = link.cast()?;
  let properties: IPropertyStore = link.cast()?;
  let shortcut_path = HSTRING::from(shortcut.as_os_str());
  if shortcut.exists() {
    persist.Load(&shortcut_path, STGM_READWRITE)?;
    let value = properties.GetValue(&PKEY_AppUserModel_ID)?;
    let existing_id = if value.is_empty() {
      String::new()
    } else {
      BSTR::try_from(&value)?.to_string()
    };
    let same_target = shortcut_target(&link)? == executable;
    if existing_id == app_id && same_target {
      return Ok(false);
    }
    // 允许给本程序已有的无身份入口补齐属性，不接管其他应用的同名入口。
    if existing_id != app_id && !(existing_id.is_empty() && same_target) {
      return Err(windows::core::Error::new(
        windows::Win32::Foundation::E_FAIL,
        "开始菜单中存在其他应用的同名快捷方式",
      ));
    }
  }
  let target = HSTRING::from(executable.as_os_str());
  link.SetPath(&target)?;
  if let Some(parent) = executable.parent() {
    link.SetWorkingDirectory(&HSTRING::from(parent.as_os_str()))?;
  }
  link.SetIconLocation(&target, 0)?;
  let mut identity = PROPVARIANT::default();
  // 属性存储要求 VT_LPWSTR；PROPVARIANT 的 Drop 负责释放 SHStrDupW 分配的内存。
  (*identity.Anonymous.Anonymous).vt = VT_LPWSTR;
  (*identity.Anonymous.Anonymous).Anonymous.pwszVal = SHStrDupW(&HSTRING::from(app_id))?;
  properties.SetValue(&PKEY_AppUserModel_ID, &identity)?;
  properties.Commit()?;
  persist.Save(&shortcut_path, true)?;
  Ok(true)
}

#[cfg(test)]
#[path = "../test/windows-notifications.rs"]
mod tests;

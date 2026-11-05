use super::*;
use windows::core::{Interface, BSTR, HSTRING};
use windows::Win32::Storage::EnhancedStorage::PKEY_AppUserModel_ID;
use windows::Win32::System::Com::{
  CoCreateInstance, CoInitializeEx, CoUninitialize, IPersistFile, CLSCTX_INPROC_SERVER,
  COINIT_APARTMENTTHREADED, STGM_READ,
};
use windows::Win32::UI::Shell::PropertiesSystem::IPropertyStore;
use windows::Win32::UI::Shell::{IShellLinkW, ShellLink};

#[test]
fn creates_notification_identity_and_updates_moved_executable() {
  let root = std::env::temp_dir().join(format!("topos-shortcut-test-{}", std::process::id()));
  std::fs::create_dir_all(&root).unwrap();
  let shortcut = root.join("客户端.lnk");
  let executable = std::env::current_exe().unwrap();
  assert!(ensure_shortcut(&shortcut, &executable, "dev.topos.test").unwrap());
  let original = std::fs::read(&shortcut).unwrap();
  assert!(!ensure_shortcut(&shortcut, &executable, "dev.topos.test").unwrap());
  assert_eq!(original, std::fs::read(&shortcut).unwrap());
  assert_shortcut(&shortcut, &executable);
  let moved = root.join("移动后的客户端.exe");
  std::fs::copy(&executable, &moved).unwrap();
  assert!(ensure_shortcut(&shortcut, &moved, "dev.topos.test").unwrap());
  assert_shortcut(&shortcut, &moved);
  assert!(!ensure_shortcut(&shortcut, &moved, "dev.topos.test").unwrap());
  let before_collision = std::fs::read(&shortcut).unwrap();
  assert!(ensure_shortcut(&shortcut, &moved, "dev.topos.other").is_err());
  assert_eq!(before_collision, std::fs::read(&shortcut).unwrap());
  std::fs::remove_dir_all(root).unwrap();
}

fn assert_shortcut(shortcut: &Path, executable: &Path) {
  unsafe {
    CoInitializeEx(None, COINIT_APARTMENTTHREADED).ok().unwrap();
    {
      let link: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER).unwrap();
      link
        .cast::<IPersistFile>()
        .unwrap()
        .Load(&HSTRING::from(shortcut.as_os_str()), STGM_READ)
        .unwrap();
      let property = link
        .cast::<IPropertyStore>()
        .unwrap()
        .GetValue(&PKEY_AppUserModel_ID)
        .unwrap();
      assert_eq!(
        BSTR::try_from(&property).unwrap().to_string(),
        "dev.topos.test"
      );
      let mut path = [0u16; 32768];
      link.GetPath(&mut path, std::ptr::null_mut(), 0).unwrap();
      let len = path.iter().position(|c| *c == 0).unwrap();
      assert_eq!(
        std::path::PathBuf::from(String::from_utf16(&path[..len]).unwrap()),
        executable
      );
    }
    CoUninitialize();
  }
}

#[test]
fn repairs_own_shortcut_without_identity_and_preserves_other_target() {
  let root = std::env::temp_dir().join(format!("topos-shortcut-repair-{}", std::process::id()));
  std::fs::create_dir_all(&root).unwrap();
  let shortcut = root.join("已有入口.lnk");
  let executable = std::env::current_exe().unwrap();
  unsafe {
    CoInitializeEx(None, COINIT_APARTMENTTHREADED).ok().unwrap();
    {
      let link: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER).unwrap();
      link
        .SetPath(&HSTRING::from(executable.as_os_str()))
        .unwrap();
      link
        .cast::<IPersistFile>()
        .unwrap()
        .Save(&HSTRING::from(shortcut.as_os_str()), true)
        .unwrap();
    }
    CoUninitialize();
  }
  let original = std::fs::read(&shortcut).unwrap();
  assert!(ensure_shortcut(&shortcut, &root.join("其他应用.exe"), "dev.topos.test").is_err());
  assert_eq!(original, std::fs::read(&shortcut).unwrap());
  assert!(ensure_shortcut(&shortcut, &executable, "dev.topos.test").unwrap());
  assert_shortcut(&shortcut, &executable);
  std::fs::remove_dir_all(root).unwrap();
}

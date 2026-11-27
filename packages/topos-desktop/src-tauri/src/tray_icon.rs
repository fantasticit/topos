use tauri::{image::Image, AppHandle, Theme};

const LIGHT: Image<'static> = tauri::include_image!("./icons/tray-light.png");
const DARK: Image<'static> = tauri::include_image!("./icons/tray-dark.png");

pub(super) fn image(theme: Theme) -> Image<'static> {
  if cfg!(target_os = "macos") || theme != Theme::Dark {
    LIGHT.clone()
  } else {
    DARK.clone()
  }
}

pub(super) fn apply(app: &AppHandle, theme: Theme) {
  if let Some(tray) = app.tray_by_id("main") {
    let _ = tray.set_icon(Some(image(theme)));
  }
}

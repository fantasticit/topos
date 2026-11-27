//! 可选设备能力明确报告未装配；不以保存设置或申请授权代替实际捕获。
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct NativePortAvailability {
  audio_capture: bool,
  screen_capture: bool,
  global_shortcut: bool,
  window_shortcut: bool,
  text_insertion: bool,
}

pub(super) fn desktop_native_ports() -> NativePortAvailability {
  NativePortAvailability {
    audio_capture: false,
    screen_capture: false,
    global_shortcut: false,
    window_shortcut: true,
    text_insertion: false,
  }
}

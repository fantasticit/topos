//! 独立桌宠窗口的点击穿透：参考 dsh-pet `runtime/electron-helper/pointer-target.js`。
//!
//! 窗口比宠物身体大一圈（四周透明余量、快捷栏位置），透明像素挡住下层应用是不可接受的。
//! 这里每 60ms 取一次真实光标位置，按「渲染端是否正在使用输入 → 光标是否在身体区 →
//! 是否在窗口内」的顺序裁决窗口要不要穿透。渲染端的「正在使用输入」必须能否决位置判定：
//! 拖拽时宠物由弹簧追光标、天然滞后，光标可能跑出窗口，此时翻回穿透会切断拖拽的输入链。

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::Duration;

use tauri::{AppHandle, Manager};

pub const POINTER_POLL: Duration = Duration::from_millis(60);

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Rect {
  pub x: f64,
  pub y: f64,
  pub width: f64,
  pub height: f64,
}

impl Rect {
  fn contains(&self, x: f64, y: f64) -> bool {
    x >= self.x && x <= self.x + self.width && y >= self.y && y <= self.y + self.height
  }
}

#[derive(Default)]
pub struct PointerState {
  /** 身体区，窗口内逻辑坐标；渲染端未上报前为 `None`，此时从不穿透。 */
  pub hit: Mutex<Option<Rect>>,
  /** 渲染端正在使用输入（拖拽中、快捷栏打开）。 */
  pub busy: AtomicBool,
  /** 当前是否穿透，只在变化时调用原生接口。 */
  ignoring: AtomicBool,
  started: AtomicBool,
}

/**
 * 新的穿透状态。`point` 是光标相对窗口左上角的逻辑坐标，`size` 是窗口逻辑尺寸。
 *
 * - 正在使用输入 → 不穿透（最高优先级）；
 * - 光标在身体区 → 不穿透；
 * - 光标在窗口外 → 穿透；
 * - 光标在窗口余量内 → 保持现状（快捷栏等窗口内控件移出身体区后仍点得到）。
 */
pub fn decide_ignore(
  hit: Option<Rect>,
  point: (f64, f64),
  size: (f64, f64),
  ignoring: bool,
  busy: bool,
) -> bool {
  let Some(hit) = hit else {
    return false;
  };
  if busy {
    return false;
  }
  let (x, y) = point;
  let inside = x >= 0.0 && y >= 0.0 && x < size.0 && y < size.1;
  if !inside {
    return true;
  }
  if hit.contains(x, y) {
    return false;
  }
  ignoring
}

fn poll_once(app: &AppHandle) {
  let Some(window) = app.get_webview_window("desktop-pet") else {
    return;
  };
  let Some(state) = app.try_state::<PointerState>() else {
    return;
  };
  if !window.is_visible().unwrap_or(false) {
    return;
  }
  let (Ok(cursor), Ok(position), Ok(size), Ok(scale)) = (
    app.cursor_position(),
    window.outer_position(),
    window.outer_size(),
    window.scale_factor(),
  ) else {
    return;
  };
  let hit = *state.hit.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
  let point = (
    (cursor.x - f64::from(position.x)) / scale,
    (cursor.y - f64::from(position.y)) / scale,
  );
  let logical = (f64::from(size.width) / scale, f64::from(size.height) / scale);
  let ignoring = state.ignoring.load(Ordering::SeqCst);
  let next = decide_ignore(hit, point, logical, ignoring, state.busy.load(Ordering::SeqCst));
  if next != ignoring && window.set_ignore_cursor_events(next).is_ok() {
    state.ignoring.store(next, Ordering::SeqCst);
  }
}

/** 起一条常驻轮询线程；重复调用只起一份。 */
pub fn start(app: &AppHandle) {
  let Some(state) = app.try_state::<PointerState>() else {
    return;
  };
  if state.started.swap(true, Ordering::SeqCst) {
    return;
  }
  let handle = app.clone();
  std::thread::spawn(move || loop {
    std::thread::sleep(POINTER_POLL);
    poll_once(&handle);
  });
}

#[cfg(test)]
mod tests {
  use super::*;

  const HIT: Rect = Rect { x: 40.0, y: 20.0, width: 100.0, height: 150.0 };
  const SIZE: (f64, f64) = (248.0, 292.0);

  #[test]
  fn never_ignores_before_hit_region() {
    assert!(!decide_ignore(None, (-10.0, -10.0), SIZE, true, false));
  }

  #[test]
  fn body_is_interactive_outside_window_passes_through() {
    assert!(!decide_ignore(Some(HIT), (80.0, 80.0), SIZE, true, false));
    assert!(decide_ignore(Some(HIT), (-1.0, 80.0), SIZE, false, false));
    assert!(decide_ignore(Some(HIT), (80.0, 300.0), SIZE, false, false));
  }

  #[test]
  fn margin_keeps_current_state() {
    assert!(decide_ignore(Some(HIT), (10.0, 250.0), SIZE, true, false));
    assert!(!decide_ignore(Some(HIT), (10.0, 250.0), SIZE, false, false));
  }

  #[test]
  fn busy_overrides_position() {
    assert!(!decide_ignore(Some(HIT), (-50.0, -50.0), SIZE, true, true));
  }
}

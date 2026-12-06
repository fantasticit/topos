//! **主窗口记住上次的位置与大小。**
//!
//! 每次启动都回到配置里那个 1280×800，外接屏、分屏的用户每次都要重新拖。这里把主窗口
//! 正常状态下的外框位置、内容尺寸与是否最大化记在 `<数据根>/desktop/main-window.json`，
//! 启动时恢复。
//!
//! **记的是"正常状态"那一份**：最大化时不覆盖它，只记一个"最大化"标记——否则下次取消
//! 最大化，窗口会缩回一个铺满整屏的"正常"尺寸。最小化、全屏时不记。
//!
//! **多屏越界在恢复时处理**：显示器拔掉、分辨率调小之后，上次的位置可能落在一片不存在
//! 的区域里，或尺寸比现在任何一块屏都大。尺寸先按落点那块屏收窄（{@link fitted}），
//! 位置交给启动时本来就有的救援（`window_rescue`）拉回可见区域，不另写一套判据。
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, WebviewWindow};

use super::window_rescue::Rect;

/// 小于这个尺寸的记录视为损坏：一个点不开、拖不动的窗口比默认尺寸更糟。
const MIN_SIZE: (u32, u32) = (400, 300);
const MAX_SIZE: u32 = 32_768;
/// 拖动、缩放时事件连发，停下这么久再写盘。
const SAVE_DELAY: Duration = Duration::from_millis(400);

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub(super) struct Saved {
  x: i32,
  y: i32,
  width: u32,
  height: u32,
  maximized: bool,
}

static GENERATION: AtomicU64 = AtomicU64::new(0);

fn state_path(app: &AppHandle) -> Option<PathBuf> {
  crate::data_root(app).map(|root| root.join("desktop").join("main-window.json"))
}

/// 读出上次的记录；缺席、损坏、尺寸不合理一律当作没有（回到配置里的默认尺寸）。
fn decode(bytes: &[u8]) -> Option<Saved> {
  let saved: Saved = serde_json::from_slice(bytes).ok()?;
  let sane = (MIN_SIZE.0..=MAX_SIZE).contains(&saved.width)
    && (MIN_SIZE.1..=MAX_SIZE).contains(&saved.height);
  sane.then_some(saved)
}

/// 尺寸按"露出最多的那块屏"收窄；一块屏都不知道时原样返回（不凭空猜）。
fn fitted(saved: Saved, monitors: &[Rect]) -> Saved {
  let window = Rect { x: saved.x, y: saved.y, width: saved.width as i32, height: saved.height as i32 };
  let area = |monitor: &Rect| {
    let width = (window.x + window.width).min(monitor.x + monitor.width) - window.x.max(monitor.x);
    let height = (window.y + window.height).min(monitor.y + monitor.height) - window.y.max(monitor.y);
    i64::from(width.max(0)) * i64::from(height.max(0))
  };
  let Some(target) = monitors.iter().max_by_key(|one| area(one)) else {
    return saved;
  };
  // 收窄不低于最小尺寸：一块比最小尺寸还小的屏上，宁可超出也不缩成点不开的窗口。
  let limit = |screen: i32, floor: u32| u32::try_from(screen).unwrap_or(0).max(floor);
  Saved {
    width: saved.width.min(limit(target.width, MIN_SIZE.0)),
    height: saved.height.min(limit(target.height, MIN_SIZE.1)),
    ..saved
  }
}

/// 这一刻该记下什么：最大化时沿用上一份正常尺寸、只改标记；没有上一份正常尺寸就不记。
fn next_saved(previous: Option<Saved>, current: Rect, maximized: bool) -> Option<Saved> {
  if maximized {
    return previous.map(|normal| Saved { maximized: true, ..normal });
  }
  let saved = Saved {
    x: current.x,
    y: current.y,
    width: u32::try_from(current.width).ok()?,
    height: u32::try_from(current.height).ok()?,
    maximized: false,
  };
  decode(&serde_json::to_vec(&saved).ok()?)
}

fn read(path: &Path) -> Option<Saved> {
  decode(&std::fs::read(path).ok()?)
}

fn write(path: &Path, saved: Saved) -> std::io::Result<()> {
  std::fs::create_dir_all(path.parent().unwrap_or(path))?;
  let pending = path.with_extension("pending");
  std::fs::write(&pending, serde_json::to_vec(&saved).map_err(std::io::Error::other)?)?;
  std::fs::rename(&pending, path)
}

fn monitors_of(window: &WebviewWindow) -> Vec<Rect> {
  window
    .available_monitors()
    .unwrap_or_default()
    .iter()
    .map(|one| Rect {
      x: one.position().x,
      y: one.position().y,
      width: one.size().width as i32,
      height: one.size().height as i32,
    })
    .collect()
}

/// 启动时恢复。必须在窗口拉回（`rescue_main_window`）之前调用：位置越界交给它处理。
pub(super) fn restore(app: &AppHandle) {
  let (Some(path), Some(window)) = (state_path(app), app.get_webview_window("main")) else {
    return;
  };
  let Some(saved) = read(&path) else {
    return;
  };
  let saved = fitted(saved, &monitors_of(&window));
  // 先移入目标屏，让原生缩放状态更新，再应用尺寸（与内容窗恢复同一顺序）。
  let _ = window.set_position(tauri::PhysicalPosition::new(saved.x, saved.y));
  let _ = window.set_size(tauri::PhysicalSize::new(saved.width, saved.height));
  if saved.maximized {
    let _ = window.maximize();
  }
}

/// 主窗口移动或缩放后调用：停顿片刻再记，只写最后一次。
pub(super) fn changed(app: &AppHandle) {
  let generation = GENERATION.fetch_add(1, Ordering::SeqCst) + 1;
  let app = app.clone();
  tauri::async_runtime::spawn(async move {
    tokio::time::sleep(SAVE_DELAY).await;
    if GENERATION.load(Ordering::SeqCst) != generation {
      return;
    }
    if let Err(error) = persist(&app) {
      super::log_line(&app, &format!("[窗口] 记录主窗口位置失败：{error}"));
    }
  });
}

fn persist(app: &AppHandle) -> Result<(), String> {
  let (Some(path), Some(window)) = (state_path(app), app.get_webview_window("main")) else {
    return Ok(());
  };
  if window.is_minimized().unwrap_or(true) || window.is_fullscreen().unwrap_or(true) {
    return Ok(());
  }
  let position = window.outer_position().map_err(|error| error.to_string())?;
  let size = window.inner_size().map_err(|error| error.to_string())?;
  let current = Rect { x: position.x, y: position.y, width: size.width as i32, height: size.height as i32 };
  let maximized = window.is_maximized().unwrap_or(false);
  match next_saved(read(&path), current, maximized) {
    Some(saved) => write(&path, saved).map_err(|error| error.to_string()),
    None => Ok(()),
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  fn saved(x: i32, y: i32, width: u32, height: u32) -> Saved {
    Saved { x, y, width, height, maximized: false }
  }

  #[test]
  fn 缺席损坏或尺寸不合理的记录当作没有() {
    assert_eq!(decode(b""), None);
    assert_eq!(decode(b"{"), None);
    assert_eq!(decode(br#"{"x":0,"y":0,"width":10,"height":10,"maximized":false}"#), None);
    assert_eq!(decode(br#"{"x":0,"y":0,"width":99999,"height":900,"maximized":false}"#), None);
    assert_eq!(
      decode(br#"{"x":-20,"y":40,"width":1400,"height":900,"maximized":true}"#),
      Some(Saved { x: -20, y: 40, width: 1400, height: 900, maximized: true })
    );
  }

  #[test]
  fn 尺寸按落点那块屏收窄_屏未知时原样() {
    let small = Rect { x: 0, y: 0, width: 1280, height: 720 };
    let large = Rect { x: 1280, y: 0, width: 2560, height: 1440 };
    // 上次在大屏上 2400×1300，大屏拔掉后只剩小屏：收窄到小屏的尺寸。
    assert_eq!(fitted(saved(1400, 50, 2400, 1300), &[small]), saved(1400, 50, 1280, 720));
    // 大屏还在：放得下，不动。
    assert_eq!(fitted(saved(1400, 50, 2400, 1300), &[small, large]), saved(1400, 50, 2400, 1300));
    assert_eq!(fitted(saved(1400, 50, 2400, 1300), &[]), saved(1400, 50, 2400, 1300));
  }

  #[test]
  fn 最大化时只改标记_保留上一份正常尺寸() {
    let normal = saved(100, 80, 1500, 950);
    let screen = Rect { x: 0, y: 0, width: 2560, height: 1440 };
    assert_eq!(
      next_saved(Some(normal), screen, true),
      Some(Saved { maximized: true, ..normal })
    );
    assert_eq!(next_saved(None, screen, true), None);
    let moved = Rect { x: 300, y: 200, width: 1600, height: 1000 };
    assert_eq!(next_saved(Some(normal), moved, false), Some(saved(300, 200, 1600, 1000)));
    let tiny = Rect { x: 0, y: 0, width: 50, height: 50 };
    assert_eq!(next_saved(Some(normal), tiny, false), None);
  }

  #[test]
  fn 写入后读回同一份记录() {
    let directory = tempfile::tempdir().unwrap();
    let path = directory.path().join("desktop").join("main-window.json");
    let value = Saved { x: -1200, y: 30, width: 1440, height: 900, maximized: true };
    write(&path, value).unwrap();
    assert_eq!(read(&path), Some(value));
  }
}

//! **把移出可见区域的窗口拉回来。**
//!
//! Windows 上这个壳关掉了系统装饰（`tauri.windows.conf.json` 的 `decorations: false`），
//! 三个窗控由界面自绘在右上角。窗口一旦被拖到屏幕右侧之外，那三颗按钮跟着出了屏幕：
//! 关不掉、最小化不了，而唯一能把它拖回来的地方（工作栏那条拖拽区）在弹窗打开时又被
//! 遮罩盖住——实测的死锁就是这么形成的，用户只剩下任务管理器一条路。
//!
//! 这里只回答一个问题：**这个窗口现在还够得着吗；够不着的话该挪到哪。** 判定写成纯
//! 函数，因为它要在没有显示器的测试进程里被验证——`set_position` 那一步没什么可验的，
//! 会不会挪、挪到哪才是。

/// 屏幕坐标系里的一块矩形，单位是物理像素。显示器与窗口共用它。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Rect {
  pub x: i32,
  pub y: i32,
  pub width: i32,
  pub height: i32,
}

/// 启动时要求露出来的最小一块：够得着窗控，也够得着那条拖拽区。
///
/// 比"露出一个像素"严得多是刻意的：一条 3 像素的窗口边缘在屏幕上，用户既点不到窗控
/// 也捏不住边框，与完全看不见没有区别。
pub const STARTUP_MIN_VISIBLE: (i32, i32) = (240, 80);

/// 窗口移动过程中的判据：**只有完全看不见才动它**。
///
/// 用户自己把窗口拖到只剩一条边是他的自由，拖动时把他弹回来只会让人以为窗口坏了。
/// 这一档守的是另一件事：显示器被拔掉、分辨率变了之后，系统把窗口留在了一片不存在的
/// 区域里——那时它一个像素都不在任何一块屏幕上。
pub const MOVED_MIN_VISIBLE: (i32, i32) = (1, 1);

fn overlap(low: i32, high: i32, other_low: i32, other_high: i32) -> i32 {
  (high.min(other_high) - low.max(other_low)).max(0)
}

fn visible_size(window: Rect, monitor: Rect) -> (i32, i32) {
  (
    overlap(window.x, window.x + window.width, monitor.x, monitor.x + monitor.width),
    overlap(window.y, window.y + window.height, monitor.y, monitor.y + monitor.height),
  )
}

/// 把窗口按住在这块显示器里。
///
/// 窗口比显示器还大时贴左上角：那种情况下没有"完全放得下"的位置，而左上角至少让
/// 标题区与窗控都落在屏幕内。
fn clamped_into(window: Rect, monitor: Rect) -> (i32, i32) {
  let max_x = monitor.x + (monitor.width - window.width).max(0);
  let max_y = monitor.y + (monitor.height - window.height).max(0);
  (window.x.clamp(monitor.x, max_x), window.y.clamp(monitor.y, max_y))
}

/// 这个窗口该被挪到哪；不需要挪就是 `None`。
///
/// **不知道屏幕在哪时一步都不挪**（`monitors` 为空）：凭空猜一个坐标，比让窗口留在
/// 原地更容易把它送到另一块看不见的地方。
fn rescue_target(window: Rect, monitors: &[Rect], min: (i32, i32)) -> Option<(i32, i32)> {
  let sizes: Vec<(i32, i32)> = monitors.iter().map(|one| visible_size(window, *one)).collect();
  if sizes.iter().any(|(w, h)| *w >= min.0 && *h >= min.1) {
    return None;
  }
  // 落到"露出得最多"的那块屏上：多显示器时，这通常就是用户刚刚把窗口推出去的那一块，
  // 把它拉回原来那块屏比拉回主屏更接近他的意图。全都没交集时退回第一块。
  let target = sizes
    .iter()
    .enumerate()
    .max_by_key(|(_, (w, h))| w.saturating_mul(*h))
    .map(|(index, _)| monitors[index])?;
  Some(clamped_into(window, target))
}

/// 只为处于正常显示状态的窗口计算救援位置；状态读取失败时不改动窗口。
pub fn restored_rescue_target(
  window: Rect,
  minimized: Option<bool>,
  monitors: &[Rect],
  min: (i32, i32),
) -> Option<(i32, i32)> {
  // Windows 最小化坐标不属于桌面布局，移动会重新触发 Moved 并形成循环。
  if minimized != Some(false) {
    return None;
  }
  rescue_target(window, monitors, min)
}

#[cfg(test)]
mod tests {
  use super::*;

  const SCREEN: Rect = Rect { x: 0, y: 0, width: 1920, height: 1080 };
  const WINDOW: Rect = Rect { x: 0, y: 0, width: 1280, height: 800 };

  #[test]
  fn 最小化产生的屏外坐标不会触发救援移动() {
    // 真 Windows 最小化时测得的外框；移动它会再次产生同样的 Moved 事件。
    let minimized = Rect { x: -32000, y: -32000, width: 314, height: 50 };

    assert_eq!(restored_rescue_target(minimized, Some(true), &[SCREEN], MOVED_MIN_VISIBLE), None);
  }

  #[test]
  fn 读不到最小化状态时不猜测窗口需要移动() {
    assert_eq!(
      restored_rescue_target(Rect { x: 2400, ..WINDOW }, None, &[SCREEN], MOVED_MIN_VISIBLE),
      None
    );
  }

  #[test]
  fn 恢复显示后仍会救援落在已拔掉副屏上的窗口() {
    let away = Rect { x: 2400, ..WINDOW };

    assert_eq!(restored_rescue_target(away, Some(true), &[SCREEN], MOVED_MIN_VISIBLE), None);
    assert_eq!(
      restored_rescue_target(away, Some(false), &[SCREEN], MOVED_MIN_VISIBLE),
      Some((640, 0))
    );
  }

  #[test]
  fn 窗口完全在屏幕右边外面时被拉回屏内() {
    let away = Rect { x: 2400, ..WINDOW };

    let (x, y) = rescue_target(away, &[SCREEN], STARTUP_MIN_VISIBLE).expect("应当救援");

    assert_eq!((x, y), (640, 0));
    assert_eq!(rescue_target(Rect { x, y, ..WINDOW }, &[SCREEN], STARTUP_MIN_VISIBLE), None);
  }

  #[test]
  fn 窗口好端端在屏幕里就不许动它() {
    assert_eq!(rescue_target(WINDOW, &[SCREEN], STARTUP_MIN_VISIBLE), None);
  }

  /// 只剩一条边露在屏幕上时，窗控与拖拽区都够不着——那是这次要修的死锁本身。
  #[test]
  fn 只露出一条边算够不着() {
    let sliver = Rect { x: 1820, ..WINDOW };

    assert_eq!(rescue_target(sliver, &[SCREEN], STARTUP_MIN_VISIBLE), Some((640, 0)));
    // 但用户拖动时不许打断他：那一档只在完全看不见时才管。
    assert_eq!(rescue_target(sliver, &[SCREEN], MOVED_MIN_VISIBLE), None);
  }

  #[test]
  fn 副屏上的窗口不算越界() {
    let second = Rect { x: 1920, y: 0, width: 1920, height: 1080 };
    let on_second = Rect { x: 2100, y: 100, ..WINDOW };

    assert_eq!(rescue_target(on_second, &[SCREEN, second], STARTUP_MIN_VISIBLE), None);
  }

  /// 副屏被拔掉之后系统把窗口留在了那片不存在的区域里：拉回它**刚才那块屏**的位置。
  #[test]
  fn 副屏拔掉后拉回仍然在的那块屏() {
    let orphan = Rect { x: 2100, y: 100, ..WINDOW };

    assert_eq!(rescue_target(orphan, &[SCREEN], MOVED_MIN_VISIBLE), Some((640, 100)));
  }

  #[test]
  fn 不知道屏幕在哪时一步都不挪() {
    assert_eq!(rescue_target(Rect { x: 9000, ..WINDOW }, &[], STARTUP_MIN_VISIBLE), None);
  }

  #[test]
  fn 窗口比屏幕还大时贴左上角() {
    let huge = Rect { x: 5000, y: 5000, width: 2560, height: 1600 };

    assert_eq!(rescue_target(huge, &[SCREEN], STARTUP_MIN_VISIBLE), Some((0, 0)));
  }
}

//! **退出流程与「正在退出」门闩。**（`openspec/changes/topos-desktop-quit-and-startup-latency`）
//!
//! ## 为什么要有这个文件
//!
//! 从前关窗退出与托盘「退出」都是：在 UI 线程上同步等后台服务收场（最多 8 s），然后
//! `app.exit(0)`。窗口在这段时间一直显示，而后台服务先关监听、后退出进程，于是用户先看到
//! 一整屏「后台服务连接中断」，Windows 上超过 5 s 还会被系统标成「未响应」。
//!
//! 改成：**先隐藏所有窗口，再在后台线程等后台服务收场，最后退出进程。**
//!
//! 放开 UI 线程之后，一条原本被「UI 线程堵着、invoke 得不到处理」偶然挡住的竞态变成活的：
//! 页面断线后重连 → `mint_ticket` 发现会话凭证已被清掉 → `reconnect` → `connect_once`
//! 读不到 `daemon.json` → **在退出途中又拉起一个新的后台服务**。于是有了门闩：门闩关上
//! 之后，凡是可能把后台服务重新拉起来的入口一律不动作。
//!
//! ## 状态机
//!
//! ```text
//!            begin()                      finish()，期间无人要求打开
//! Running ───────────▶ Quitting{reopen} ─────────────────────────────▶ Exiting ──▶ 进程退出
//!    ▲                     │  request_open() → reopen = true
//!    │                     │  begin()        → reopen = false（又一次明确退出，以它为准）
//!    └─────────────────────┘
//!       finish()，期间有人要求打开：回到 Running，在本进程里重新走一遍启动
//! ```
//!
//! 门闩「关上」= 不在 `Running`。这里只放**判定与编排**，不碰 Tauri：判定要测得出来，
//! 而 `AppHandle` 在单测里造不出来。

use std::sync::Mutex;

/// 退出流程走到了哪一步。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Phase {
  /// 正常运行。门闩开着。
  Running,
  /// 窗口已隐藏，后台线程正在等后台服务收场。`reopen`：这期间有人要求重新打开。
  Quitting { reopen: bool },
  /// 收尾已结束且不重开，进程即将退出。
  Exiting,
}

/// 一次「打开窗口」的请求（再次双击、单实例回调、托盘「打开」、Dock 图标）该怎么办。
#[derive(Debug, PartialEq, Eq)]
pub enum OpenRequest {
  /// 照常把窗口拉回来。
  Show,
  /// 正在退出：记下来，等收尾结束再重新打开。**此刻不许拉起任何东西。**
  Deferred,
}

/// 收尾结束之后做什么。
#[derive(Debug, PartialEq, Eq)]
pub enum AfterQuit {
  Exit,
  Reopen,
}

/// 「正在退出」门闩。
pub struct QuitGate {
  phase: Mutex<Phase>,
}

impl Default for QuitGate {
  fn default() -> Self {
    Self {
      phase: Mutex::new(Phase::Running),
    }
  }
}

impl QuitGate {
  fn with<T>(&self, step: impl FnOnce(&mut Phase) -> T) -> T {
    // 锁中毒只可能来自另一条线程在持锁时 panic；那时仍按里面的值办，不让退出卡死。
    let mut guard = self.phase.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    step(&mut guard)
  }

  pub fn phase(&self) -> Phase {
    self.with(|phase| *phase)
  }

  /// 门闩关着吗。**关着时任何可能拉起后台服务的入口都不动作。**
  pub fn is_closed(&self) -> bool {
    !matches!(self.phase(), Phase::Running)
  }

  /// 开始退出。只有第一次返回 `true`（由它去隐藏窗口、起收尾线程）。
  ///
  /// 退出途中再来一次明确的退出（托盘「退出」）：不重复收尾，但**取消待办的重开**——
  /// 用户最后一个动作是「退出」，以它为准。
  pub fn begin(&self) -> bool {
    self.with(|phase| match *phase {
      Phase::Running => {
        *phase = Phase::Quitting { reopen: false };
        true
      }
      Phase::Quitting { .. } => {
        *phase = Phase::Quitting { reopen: false };
        false
      }
      Phase::Exiting => false,
    })
  }

  /// 有人要求打开窗口。
  ///
  /// `Exiting` 也答 `Deferred`：收尾已经结束、进程正在退出，这时把窗口拉回来只会得到一个
  /// 马上消失的窗口。这一档的请求会丢失（窗口是几毫秒量级），如实记在 design 里。
  pub fn request_open(&self) -> OpenRequest {
    self.with(|phase| match *phase {
      Phase::Running => OpenRequest::Show,
      Phase::Quitting { .. } => {
        *phase = Phase::Quitting { reopen: true };
        OpenRequest::Deferred
      }
      Phase::Exiting => OpenRequest::Deferred,
    })
  }

  /// 后台服务已经收场：决定退出还是重开。重开时门闩当场打开，回到 `Running`。
  pub fn finish(&self) -> AfterQuit {
    self.with(|phase| {
      if *phase == (Phase::Quitting { reopen: true }) {
        *phase = Phase::Running;
        AfterQuit::Reopen
      } else {
        *phase = Phase::Exiting;
        AfterQuit::Exit
      }
    })
  }

  /// 原生交接尚未完成时恢复运行；已经进入 Exiting 的流程不得被重新打开。
  pub fn cancel(&self) {
    self.with(|phase| {
      if matches!(*phase, Phase::Quitting { .. }) { *phase = Phase::Running; }
    });
  }

  /// 进程正在退出（`RunEvent::Exit`，含 macOS 的 Cmd+Q）：门闩永久关上。
  pub fn seal(&self) {
    self.with(|phase| *phase = Phase::Exiting);
  }
}

/// 退出流程要用到的那几样外部动作。产线由 `AppHandle` 实现，单测用记录替身。
pub trait QuitHost: Send + 'static {
  fn gate(&self) -> &QuitGate;
  /// 隐藏全部窗口。**在调用线程上立即做**：用户点下去那一刻窗口就该消失。
  fn hide_windows(&self);
  /// 请后台服务收场并等它退出（含 8 s 超时硬杀）。**只在收尾线程上调。**
  fn shutdown_daemon(&self);
  fn exit(&self);
  /// 收尾期间有人要求打开：后台服务退干净之后在本进程里重新走一遍启动。
  fn reopen(&self);
}

/// 收尾线程上要跑的那件事。
pub type QuitJob = Box<dyn FnOnce() + Send>;

/**
 * **开始退出：先隐藏，后台收尾，再退出或重开。**
 *
 * `spawn` 把收尾交给另一条线程（产线是 `std::thread::spawn`）。这个函数本身**不等**后台服务——
 * 它在 UI 线程上被调，等在这里就是从前那 8 s。返回是否由这一次发起了退出。
 */
pub fn begin_quit<H: QuitHost>(host: H, spawn: impl FnOnce(QuitJob)) -> bool {
  if !host.gate().begin() {
    return false;
  }
  host.hide_windows();
  spawn(Box::new(move || {
    host.shutdown_daemon();
    match host.gate().finish() {
      AfterQuit::Exit => host.exit(),
      AfterQuit::Reopen => host.reopen(),
    }
  }));
  true
}

#[cfg(test)]
mod tests {
  use std::sync::mpsc;
  use std::sync::{Arc, Mutex};
  use std::time::{Duration, Instant};

  use super::*;

  /// 记下发生过的外部动作。`shutdown` 可以被一条通道卡住，用来扮演一个收场很慢的后台服务。
  #[derive(Clone)]
  struct Recorder {
    gate: Arc<QuitGate>,
    events: Arc<Mutex<Vec<&'static str>>>,
    hold: Arc<Mutex<Option<mpsc::Receiver<()>>>>,
  }

  impl Recorder {
    fn new() -> Self {
      Self {
        gate: Arc::new(QuitGate::default()),
        events: Arc::new(Mutex::new(Vec::new())),
        hold: Arc::new(Mutex::new(None)),
      }
    }

    fn held() -> (Self, mpsc::Sender<()>) {
      let one = Self::new();
      let (release, wait) = mpsc::channel();
      *one.hold.lock().expect("锁") = Some(wait);
      (one, release)
    }

    fn seen(&self) -> Vec<&'static str> {
      self.events.lock().expect("锁").clone()
    }

    fn push(&self, event: &'static str) {
      self.events.lock().expect("锁").push(event);
    }
  }

  /// 用例里的 `QuitHost`：`gate()` 要返回借用，所以包一层持有 `Arc` 的新类型。
  struct Host(Recorder);

  impl QuitHost for Host {
    fn gate(&self) -> &QuitGate {
      &self.0.gate
    }
    fn hide_windows(&self) {
      self.0.push("hide");
    }
    fn shutdown_daemon(&self) {
      let wait = self.0.hold.lock().expect("锁").take();
      if let Some(wait) = wait {
        // 上限只防用例挂死；正常路径由用例亲手放行。
        let _ = wait.recv_timeout(Duration::from_secs(5));
      }
      self.0.push("shutdown");
    }
    fn exit(&self) {
      self.0.push("exit");
    }
    fn reopen(&self) {
      self.0.push("reopen");
    }
  }

  /// 不立刻跑、先存起来的 `spawn`：用来看「收尾开始之前」那一刻的状态。
  fn deferred() -> (Arc<Mutex<Option<QuitJob>>>, impl FnOnce(QuitJob)) {
    let slot: Arc<Mutex<Option<QuitJob>>> = Arc::new(Mutex::new(None));
    let keep = slot.clone();
    (slot, move |job| {
      *keep.lock().expect("锁") = Some(job);
    })
  }

  fn run(slot: &Arc<Mutex<Option<QuitJob>>>) {
    let job = slot.lock().expect("锁").take().expect("应当排上了收尾");
    job();
  }

  fn poll_until(mut condition: impl FnMut() -> bool) -> bool {
    let deadline = Instant::now() + Duration::from_secs(5);
    while Instant::now() < deadline {
      if condition() {
        return true;
      }
      std::thread::sleep(Duration::from_millis(5));
    }
    false
  }

  #[test]
  fn 先隐藏窗口_收尾排到之后_收完才退出() {
    let recorder = Recorder::new();
    let (slot, spawn) = deferred();

    assert!(begin_quit(Host(recorder.clone()), spawn));
    assert_eq!(recorder.seen(), vec!["hide"], "隐藏必须在收尾开始之前、在调用线程上完成");

    run(&slot);
    assert_eq!(recorder.seen(), vec!["hide", "shutdown", "exit"]);
  }

  /// **调用线程不等后台服务。** 收尾被卡住时 `begin_quit` 照样立即返回——从前这里是 UI 线程上的 8 s。
  #[test]
  fn 后台服务收场再慢_发起退出的线程也立即返回() {
    let (recorder, release) = Recorder::held();
    let started = Instant::now();

    begin_quit(Host(recorder.clone()), |job| {
      std::thread::spawn(job);
    });
    let spent = started.elapsed();
    let before_release = recorder.seen();
    release.send(()).expect("放行");
    let exited = poll_until(|| recorder.seen().contains(&"exit"));

    assert!(spent < Duration::from_secs(1), "发起退出的线程等了 {spent:?}");
    assert_eq!(before_release, vec!["hide"]);
    assert!(exited, "放行之后应当退出");
  }

  #[test]
  fn 门闩在开始退出时关上_收尾结束不重开就一直关着() {
    let recorder = Recorder::new();
    let (slot, spawn) = deferred();
    assert!(!recorder.gate.is_closed());

    begin_quit(Host(recorder.clone()), spawn);
    let during = recorder.gate.is_closed();
    run(&slot);

    assert!(during);
    assert!(recorder.gate.is_closed());
    assert_eq!(recorder.gate.request_open(), OpenRequest::Deferred);
  }

  /// **用户裁决（2026-10-30）**：退出过程中再次打开，收尾完自动重新打开。
  #[test]
  fn 收尾期间的打开请求先排队_收尾之后重新打开而不是退出() {
    let recorder = Recorder::new();
    let (slot, spawn) = deferred();
    begin_quit(Host(recorder.clone()), spawn);

    let answer = recorder.gate.request_open();
    let seen_before = recorder.seen();
    run(&slot);

    assert_eq!(answer, OpenRequest::Deferred, "收尾期间不许立即把窗口拉回来");
    assert_eq!(seen_before, vec!["hide"], "收尾期间的打开请求不许触发任何动作");
    assert_eq!(recorder.seen(), vec!["hide", "shutdown", "reopen"]);
    assert_eq!(recorder.gate.phase(), Phase::Running, "重开之后门闩打开");
  }

  #[test]
  fn 排队的打开请求之后又一次明确退出_以退出为准() {
    let recorder = Recorder::new();
    let (slot, spawn) = deferred();
    begin_quit(Host(recorder.clone()), spawn);
    recorder.gate.request_open();

    let again = begin_quit(Host(recorder.clone()), |_| panic!("不该排第二次收尾"));
    run(&slot);

    assert!(!again);
    assert_eq!(recorder.seen(), vec!["hide", "shutdown", "exit"]);
  }

  #[test]
  fn 正常运行时打开请求照常显示() {
    assert_eq!(QuitGate::default().request_open(), OpenRequest::Show);
  }

  #[test]
  fn 进程退出时门闩永久关上() {
    let gate = QuitGate::default();
    gate.seal();

    assert!(gate.is_closed());
    assert!(!gate.begin());
    assert_eq!(gate.finish(), AfterQuit::Exit);
  }
}

#[cfg(test)]
mod cancellation_tests {
  use super::*;
  #[test]
  fn 交接失败解除退出门闩_已退出状态不可逆() {
    let gate = QuitGate::default();
    assert!(gate.begin());
    gate.cancel();
    assert_eq!(gate.request_open(), OpenRequest::Show);
    gate.seal();
    gate.cancel();
    assert_eq!(gate.request_open(), OpenRequest::Deferred);
  }
}

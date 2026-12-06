//! 任务窗口（U20）：把一条任务单独开在一扇窗口里，只放它的对话与输入框。
//!
//! **同一条任务只开一扇。** 账本记「窗口标签 → 任务位置」；再次请求同一条任务时把那扇
//! 窗口带到面前，不建第二扇。窗口销毁（关窗、页面崩溃后被系统收走）时从账本里划掉，
//! 下一次请求即重新建窗。
//!
//! 窗口里提交输入不另设锁：几扇窗口连的是同一个后台服务，同一条会话的提交在宿主的
//! 会话表里串行（运行中再提交只入队），没有哪一扇窗口握着要在关窗或崩溃时归还的东西。
//!
//! 账本每变一次就把「开着窗口的任务」告诉主窗口页面：那几条正在被看，不计未查看（U18）。
use std::collections::BTreeMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;

use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};

static NEXT_WINDOW: AtomicU64 = AtomicU64::new(1);
static WINDOWS: Mutex<BTreeMap<String, TaskRef>> = Mutex::new(BTreeMap::new());

const PREFIX: &str = "task-";
const TITLE_LIMIT: usize = 200;

#[derive(Clone, Debug, PartialEq, Eq)]
struct TaskRef {
  workspace_id: String,
  session_id: String,
}

fn valid_ref(task: &TaskRef) -> bool {
  !task.workspace_id.is_empty()
    && !task.session_id.is_empty()
    && task.workspace_id.len() <= 512
    && task.session_id.len() <= 512
}

/// 窗口标题：去掉换行等控制字符、截到上限；空的给产品名。
fn window_title(title: &str) -> String {
  let clean: String = title.chars().filter(|one| !one.is_control()).take(TITLE_LIMIT).collect();
  let trimmed = clean.trim();
  if trimmed.is_empty() { "梅莉".into() } else { trimmed.into() }
}

/// 查询串里的值按字节转义：只留 RFC 3986 的非保留字符。
fn encode(value: &str) -> String {
  value
    .bytes()
    .map(|byte| match byte {
      b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => (byte as char).to_string(),
      _ => format!("%{byte:02X}"),
    })
    .collect()
}

fn page_of(task: &TaskRef) -> String {
  format!(
    "index.html?desktopSurface=task&workspaceId={}&sessionId={}",
    encode(&task.workspace_id),
    encode(&task.session_id)
  )
}

fn label_of(windows: &BTreeMap<String, TaskRef>, task: &TaskRef) -> Option<String> {
  windows.iter().find(|(_, one)| *one == task).map(|(label, _)| label.clone())
}

/// 开着窗口的任务（会话标识），去重、按标识排序。
fn session_ids(windows: &BTreeMap<String, TaskRef>) -> Vec<String> {
  let mut ids: Vec<String> = windows.values().map(|one| one.session_id.clone()).collect();
  ids.sort();
  ids.dedup();
  ids
}

fn ledger() -> std::sync::MutexGuard<'static, BTreeMap<String, TaskRef>> {
  WINDOWS.lock().unwrap_or_else(|error| error.into_inner())
}

fn reveal(window: &tauri::WebviewWindow) -> Result<(), String> {
  let _ = window.unminimize();
  window.show().map_err(|error| error.to_string())?;
  window.set_focus().map_err(|error| error.to_string())
}

pub(super) async fn open(app: &AppHandle, workspace_id: String, session_id: String, title: String) -> Result<(), String> {
  let task = TaskRef { workspace_id, session_id };
  if !valid_ref(&task) {
    return Err("任务位置无效。".into());
  }
  let existing = label_of(&ledger(), &task);
  if let Some(window) = existing.and_then(|label| app.get_webview_window(&label)) {
    return reveal(&window);
  }
  let state = super::lifecycle::control_call(app, "desktop.lifecycle.inspect", serde_json::json!({})).await?;
  if state.get("preparing").and_then(|value| value.as_bool()) != Some(false) {
    return Err("退出检查正在进行，无法打开新窗口。请取消检查后重试。".into());
  }
  let main = app.get_webview_window("main").ok_or("主窗口当前不可用。")?;
  let label = format!("{PREFIX}{}", NEXT_WINDOW.fetch_add(1, Ordering::SeqCst));
  let builder = WebviewWindowBuilder::new(app, &label, WebviewUrl::App(page_of(&task).into()))
    .title(window_title(&title))
    .inner_size(900.0, 760.0)
    .min_inner_size(430.0, 360.0)
    .transparent(false)
    .theme(main.theme().ok())
    .background_color(super::window_background::background_for_data_root(
      super::data_root(app).as_deref(), super::window_background::system_scheme(),
    ));
  // 窗口外框与主窗口一致：macOS 叠放标题栏、红绿灯同位；Windows 由页面自绘窗口控件。
  #[cfg(target_os = "macos")]
  let builder = builder
    .title_bar_style(tauri::TitleBarStyle::Overlay)
    .hidden_title(true)
    .traffic_light_position(tauri::LogicalPosition::new(12.0, 16.0))
    .accept_first_mouse(!super::focus_guard::effective());
  #[cfg(target_os = "windows")]
  let builder = builder.decorations(false);
  let window = builder.build().map_err(|_| "对话无法打开，请重试。")?;
  ledger().insert(label, task);
  announce(app);
  reveal(&window)
}

/// 窗口标题跟着任务名走（改名之后）。只认任务窗口。
pub(super) fn retitle(window: &tauri::WebviewWindow, title: &str) -> Result<(), String> {
  if !window.label().starts_with(PREFIX) {
    return Err("目标窗口无效。".into());
  }
  window.set_title(&window_title(title)).map_err(|error| error.to_string())
}

/// 窗口已销毁：从账本里划掉。不是任务窗口的标签什么也不做。
pub(super) fn forget(app: &AppHandle, label: &str) {
  if !label.starts_with(PREFIX) {
    return;
  }
  if ledger().remove(label).is_some() {
    announce(app);
  }
}

fn announce(app: &AppHandle) {
  let ids = session_ids(&ledger());
  if let Some(main) = app.get_webview_window("main") {
    let _ = main.eval(event_script(&ids));
  }
}

fn event_script(ids: &[String]) -> String {
  let detail = serde_json::json!({ "sessionIds": ids });
  format!("window.dispatchEvent(new CustomEvent('desktop-task-windows', {{detail:{detail}}}))")
}

#[cfg(test)]
mod tests {
  use super::*;

  fn task(workspace: &str, session: &str) -> TaskRef {
    TaskRef { workspace_id: workspace.into(), session_id: session.into() }
  }

  #[test]
  fn 任务位置缺项或超长时拒收() {
    assert!(valid_ref(&task("w1", "s1")));
    assert!(!valid_ref(&task("", "s1")));
    assert!(!valid_ref(&task("w1", "")));
    assert!(!valid_ref(&task(&"w".repeat(513), "s1")));
  }

  #[test]
  fn 同一条任务找回已开的那扇窗口_别的任务找不到() {
    let mut windows = BTreeMap::new();
    windows.insert("task-1".to_string(), task("w1", "s1"));
    windows.insert("task-2".to_string(), task("w1", "s2"));
    assert_eq!(label_of(&windows, &task("w1", "s1")), Some("task-1".into()));
    assert_eq!(label_of(&windows, &task("w1", "s3")), None);
    // 同一会话标识、不同工作区不算同一条任务。
    assert_eq!(label_of(&windows, &task("w2", "s1")), None);
  }

  #[test]
  fn 页面地址带齐任务位置且逐字节转义() {
    let page = page_of(&task("我的 空间", "a&b=c"));
    assert!(page.starts_with("index.html?desktopSurface=task&"));
    assert!(page.contains("workspaceId=%E6%88%91%E7%9A%84%20%E7%A9%BA%E9%97%B4"));
    assert!(page.contains("sessionId=a%26b%3Dc"));
  }

  #[test]
  fn 标题去掉控制字符并截断_空标题给产品名() {
    assert_eq!(window_title("整理\n安装文档"), "整理安装文档");
    assert_eq!(window_title("   "), "梅莉");
    assert_eq!(window_title(&"字".repeat(300)).chars().count(), TITLE_LIMIT);
  }

  #[test]
  fn 开着窗口的任务去重排序_派发脚本字段与页面监听对得上() {
    let mut windows = BTreeMap::new();
    windows.insert("task-2".to_string(), task("w1", "s2"));
    windows.insert("task-1".to_string(), task("w1", "s1"));
    assert_eq!(session_ids(&windows), vec!["s1".to_string(), "s2".to_string()]);
    let script = event_script(&session_ids(&windows));
    assert!(script.contains("'desktop-task-windows'"));
    assert!(script.contains(r#""sessionIds":["s1","s2"]"#));
  }
}

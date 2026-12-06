//! 主窗口导航请求：独立窗口（菜单栏摘要、内容窗）、系统通知与深链接都只交出
//! 「打开哪条任务 / 哪一页设置」，由主窗口页面执行，壳不建任何窗口。
//!
//! **页面还没就绪时先记下来。** 点通知、点深链接都可能把应用从冷启动拉起——那一刻页面
//! 还没加载、后台服务也没连上，直接派发的事件没有人听，用户看到的是应用开了却停在
//! 默认页。所以就绪之前只记最近的一次请求，页面就绪时（{@link ready}）取走；就绪之后
//! 直接派发。
use std::sync::Mutex;

use serde::Serialize;
use tauri::{AppHandle, Manager};

/// 一次导航请求。字段名就是页面事件里的字段名。
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub(super) enum Navigation {
  #[serde(rename_all = "camelCase")]
  Task { workspace_id: String, session_id: String },
  #[serde(rename_all = "camelCase")]
  Settings {
    #[serde(skip_serializing_if = "Option::is_none")]
    pane: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    section: Option<String>,
  },
}

/// 就绪前的那一格信箱。只留最近一次：用户连点两次，要的是后一次。
#[derive(Default)]
struct Inbox {
  ready: bool,
  pending: Option<Navigation>,
}

impl Inbox {
  /// 收下一次请求：页面已就绪就交回去立即派发，否则记下、返回 `None`。
  fn accept(&mut self, target: Navigation) -> Option<Navigation> {
    if self.ready {
      return Some(target);
    }
    self.pending = Some(target);
    None
  }

  /// 页面就绪：此后的请求直接派发，就绪前记下的那一次交还给页面。
  fn open(&mut self) -> Option<Navigation> {
    self.ready = true;
    self.pending.take()
  }
}

static INBOX: Mutex<Inbox> = Mutex::new(Inbox { ready: false, pending: None });

fn valid_location(workspace_id: &str, session_id: &str) -> bool {
  !workspace_id.is_empty()
    && !session_id.is_empty()
    && workspace_id.len() <= 512
    && session_id.len() <= 512
}

fn event_script(target: &Navigation) -> String {
  let (name, payload) = match target {
    Navigation::Task { workspace_id, session_id } => (
      "desktop-open-task",
      serde_json::json!({"workspaceId": workspace_id, "sessionId": session_id}),
    ),
    Navigation::Settings { pane, section } => (
      "desktop-open-settings",
      serde_json::json!({"pane": pane, "section": section}),
    ),
  };
  format!("window.dispatchEvent(new CustomEvent('{name}', {{detail:{payload}}}))")
}

/// 把一次导航交给主窗口，并把主窗口带到用户面前。
pub(super) fn navigate(app: &AppHandle, target: Navigation) -> Result<(), String> {
  let now = INBOX
    .lock()
    .unwrap_or_else(|error| error.into_inner())
    .accept(target);
  if let Some(target) = now {
    let main = app.get_webview_window("main").ok_or("主窗口不可用")?;
    main.eval(event_script(&target)).map_err(|error| error.to_string())?;
  }
  super::show_main_window(app.clone());
  Ok(())
}

pub(super) fn open_task(
  app: &AppHandle,
  workspace_id: String,
  session_id: String,
) -> Result<(), String> {
  if !valid_location(&workspace_id, &session_id) {
    return Err("任务位置无效。".into());
  }
  navigate(app, Navigation::Task { workspace_id, session_id })
}

/// 页面已能执行导航；返回就绪前记下的那一次（没有即 `None`）。
pub(super) fn ready() -> Option<Navigation> {
  INBOX.lock().unwrap_or_else(|error| error.into_inner()).open()
}

#[cfg(test)]
mod tests {
  use super::*;

  fn task(id: &str) -> Navigation {
    Navigation::Task { workspace_id: "w1".into(), session_id: id.into() }
  }

  #[test]
  fn 任务位置缺项或超长时拒收() {
    assert!(valid_location("w1", "s1"));
    assert!(!valid_location("", "s1"));
    assert!(!valid_location("w1", ""));
    assert!(valid_location(&"w".repeat(512), "s1"));
    assert!(!valid_location(&"w".repeat(513), "s1"));
    assert!(!valid_location("w1", &"s".repeat(513)));
  }

  #[test]
  fn 页面就绪前只记最近一次请求_就绪时交还_之后直接派发() {
    let mut inbox = Inbox::default();
    assert_eq!(inbox.accept(task("s1")), None);
    assert_eq!(inbox.accept(task("s2")), None);
    assert_eq!(inbox.open(), Some(task("s2")));
    assert_eq!(inbox.open(), None);
    assert_eq!(inbox.accept(task("s3")), Some(task("s3")));
    assert_eq!(inbox.open(), None);
  }

  #[test]
  fn 派发脚本的字段与页面监听的事件对得上() {
    let script = event_script(&task("s1"));
    assert!(script.contains("'desktop-open-task'"));
    assert!(script.contains(r#""workspaceId":"w1""#));
    assert!(script.contains(r#""sessionId":"s1""#));
    let settings = event_script(&Navigation::Settings { pane: Some("model".into()), section: None });
    assert!(settings.contains("'desktop-open-settings'"));
    assert!(settings.contains(r#""pane":"model""#));
  }

  #[test]
  fn 就绪时交还的请求按页面字段序列化() {
    let value = serde_json::to_value(task("s1")).unwrap();
    assert_eq!(value, serde_json::json!({"kind": "task", "workspaceId": "w1", "sessionId": "s1"}));
    let value = serde_json::to_value(Navigation::Settings { pane: None, section: None }).unwrap();
    assert_eq!(value, serde_json::json!({"kind": "settings"}));
  }
}

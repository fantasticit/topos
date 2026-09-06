use std::collections::HashMap;
use std::time::Duration;

use futures_util::StreamExt;
use serde::Deserialize;
use tauri::{AppHandle, Manager};
use tauri_plugin_notification::NotificationExt;
use tokio_tungstenite::tungstenite::client::IntoClientRequest;

use super::{session_of, Daemon, Session};

const RETRY_INTERVAL: Duration = Duration::from_secs(2);
const STATUS_FETCH_TIMEOUT: Duration = Duration::from_secs(1);

#[derive(Clone, Debug, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct SessionStatus {
  session_id: String,
  phase: String,
  title: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct DesktopStatus {
  sessions: Vec<SessionStatus>,
  client_notifications: bool,
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "kebab-case")]
enum Envelope {
  Snapshot {
    sessions: Vec<SessionStatus>,
    #[serde(rename = "clientNotifications")]
    client_notifications: bool,
  },
  Session { session: SessionStatus },
  Status {
    #[serde(rename = "sessionId")]
    session_id: String,
    phase: String,
    reason: Option<String>,
  },
  #[serde(other)]
  Other,
}

#[derive(Debug, PartialEq, Eq)]
struct Notice {
  title: &'static str,
  body: String,
}

pub(super) fn start(app: &AppHandle) {
  let Some(state) = app.try_state::<Daemon>() else {
    return;
  };
  if state
    .notification_monitor_started
    .swap(true, std::sync::atomic::Ordering::SeqCst)
  {
    return;
  }
  let app = app.clone();
  tauri::async_runtime::spawn(async move {
    monitor(app).await;
  });
}

async fn monitor(app: AppHandle) {
  let client = reqwest::Client::new();
  loop {
    if let Some(session) = session_of(&app) {
      if let Err(error) = watch(&app, &client, &session).await {
        eprintln!("[topos-desktop] 后台通知通道已断开：{error}");
      }
    }
    tokio::time::sleep(RETRY_INTERVAL).await;
  }
}

async fn watch(app: &AppHandle, client: &reqwest::Client, session: &Session) -> Result<(), String> {
  let mut request = format!("ws://127.0.0.1:{}/desktop-events", session.port)
    .into_client_request()
    .map_err(|error| error.to_string())?;
  request.headers_mut().insert(
    "x-topos-token",
    session.token.parse().map_err(|error| format!("通知凭证无法编码：{error}"))?,
  );
  let (mut socket, _) = tokio_tungstenite::connect_async(request)
    .await
    .map_err(|error| error.to_string())?;
  let mut enabled = true;
  let mut previous = HashMap::new();
  while let Some(message) = socket.next().await {
    let message = message.map_err(|error| error.to_string())?;
    let Ok(text) = message.into_text() else {
      continue;
    };
    let Ok(envelope) = serde_json::from_str::<Envelope>(&text) else {
      continue;
    };
    match envelope {
      Envelope::Snapshot {
        sessions,
        client_notifications,
      } => {
        enabled = client_notifications;
        previous = by_id(sessions);
      }
      Envelope::Session { session } => {
        previous.insert(session.session_id.clone(), session);
      }
      Envelope::Status {
        session_id,
        phase,
        reason,
      } => {
        let before = previous.get(&session_id).cloned();
        let after = before.clone().map(|mut status| {
          status.phase = phase;
          status
        });
        if let Some(mut after) = after {
          let foreground = window_in_foreground(app);
          if let Ok(current) = fetch(client, session, &session_id).await {
            enabled = current.client_notifications;
            if let Some(fresh) = current.sessions.into_iter().find(|one| one.session_id == session_id)
            {
              after.title = fresh.title;
            }
          }
          previous.insert(session_id, after.clone());
          let notice = before
            .as_ref()
            .and_then(|before| notice_for(before, &after, reason.as_deref()));
          if enabled && !foreground && notice.is_some() {
            let permission = super::system_preferences::notification_permission().await;
            if permission
              .ok()
              .is_some_and(super::system_preferences::notification_delivery_allowed)
            {
              deliver(app, notice);
            }
          }
        }
      }
      Envelope::Other => {}
    }
  }
  Err("宿主关闭了事件通道".into())
}

async fn fetch(
  client: &reqwest::Client,
  session: &Session,
  session_id: &str,
) -> Result<DesktopStatus, String> {
  with_deadline(
    STATUS_FETCH_TIMEOUT,
    async {
      client
        .get(format!("http://127.0.0.1:{}/desktop-status", session.port))
        .query(&[("sessionId", session_id)])
        .header("x-topos-token", &session.token)
        .send()
        .await
        .map_err(|error| error.to_string())?
        .error_for_status()
        .map_err(|error| error.to_string())?
        .json()
        .await
        .map_err(|error| error.to_string())
    },
  )
  .await
}

async fn with_deadline<T>(
  timeout: Duration,
  future: impl std::future::Future<Output = Result<T, String>>,
) -> Result<T, String> {
  tokio::time::timeout(timeout, future)
    .await
    .map_err(|_| "读取后台任务状态超时，本次沿用最近状态。".to_string())?
}

fn window_in_foreground(app: &AppHandle) -> bool {
  app
    .get_webview_window("main")
    .is_some_and(|window| window.is_visible().unwrap_or(false) && window.is_focused().unwrap_or(false))
}

fn by_id(sessions: Vec<SessionStatus>) -> HashMap<String, SessionStatus> {
  sessions
    .into_iter()
    .map(|session| (session.session_id.clone(), session))
    .collect()
}

fn deliver(app: &AppHandle, notice: Option<Notice>) {
  let Some(notice) = notice else {
    return;
  };
  if let Err(error) = app
    .notification()
    .builder()
    .title(notice.title)
    .body(notice.body)
    .show()
  {
    eprintln!("[topos-desktop] 系统通知发送失败：{error}");
  }
}

fn notice_for(
  before: &SessionStatus,
  after: &SessionStatus,
  failure_reason: Option<&str>,
) -> Option<Notice> {
  let title = match (after.phase.as_str(), failure_reason.is_some()) {
    ("idle", true) if active(&before.phase) => "任务失败",
    ("needs-input", _) if before.phase != "needs-input" => "等待您的确认",
    ("error", _) if before.phase != "error" => "任务失败",
    ("idle", false) if active(&before.phase) => "任务已完成",
    _ => return None,
  };
  let body = after
    .title
    .as_deref()
    .map(str::trim)
    .filter(|value| !value.is_empty())
    .unwrap_or(&after.session_id)
    .to_string();
  Some(Notice { title, body })
}

fn active(phase: &str) -> bool {
  matches!(phase, "running" | "queued" | "needs-input")
}

#[cfg(test)]
mod tests {
  use super::*;

  fn session(phase: &str) -> SessionStatus {
    SessionStatus {
      session_id: "s1".into(),
      phase: phase.into(),
      title: Some("  月度报告  ".into()),
    }
  }

  #[test]
  fn 只为真实状态跃迁生成通知() {
    assert_eq!(
      notice_for(&session("running"), &session("idle"), None)
        .unwrap()
        .title,
      "任务已完成"
    );
    assert_eq!(
      notice_for(&session("idle"), &session("needs-input"), None)
        .unwrap()
        .title,
      "等待您的确认"
    );
    assert_eq!(
      notice_for(&session("running"), &session("error"), None)
        .unwrap()
        .title,
      "任务失败"
    );
    assert_eq!(notice_for(&session("idle"), &session("idle"), None), None);
  }

  #[test]
  fn 完成通知要求上一状态处于活动中() {
    assert_eq!(notice_for(&session("error"), &session("idle"), None), None);
    assert_eq!(notice_for(&session("idle"), &session("idle"), None), None);
  }

  #[test]
  fn 宿主以_idle_加原因收尾时生成失败通知() {
    assert_eq!(
      notice_for(&session("running"), &session("idle"), Some("模型请求失败"))
        .unwrap()
        .title,
      "任务失败"
    );
  }

  #[test]
  fn 状态信封保留宿主失败原因() {
    let envelope: Envelope = serde_json::from_str(
      r#"{"type":"status","sessionId":"s1","phase":"idle","reason":"模型请求失败"}"#,
    )
    .unwrap();
    let Envelope::Status { reason, .. } = envelope else {
      panic!("应解析为状态信封");
    };
    assert_eq!(reason.as_deref(), Some("模型请求失败"));
  }

  #[test]
  fn 通知正文优先使用任务标题() {
    assert_eq!(
      notice_for(&session("running"), &session("idle"), None)
        .unwrap()
        .body,
      "月度报告"
    );
  }

  #[test]
  fn 状态补取挂起超时后仍能处理下一次补取() {
    use std::io::{Read, Write};

    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    let server = std::thread::spawn(move || {
      let (first, _) = listener.accept().unwrap();
      std::thread::sleep(Duration::from_millis(1_500));
      drop(first);
      let (mut second, _) = listener.accept().unwrap();
      let mut request = Vec::new();
      let mut chunk = [0_u8; 512];
      while !request.windows(4).any(|window| window == b"\r\n\r\n") {
        let read = second.read(&mut chunk).unwrap();
        if read == 0 {
          break;
        }
        request.extend_from_slice(&chunk[..read]);
      }
      let body = r#"{"sessions":[],"clientNotifications":true}"#;
      write!(
        second,
        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
        body.len(),
        body
      )
      .unwrap();
    });

    tauri::async_runtime::block_on(async {
      let client = reqwest::Client::new();
      let session = Session {
        port,
        token: "test-token".into(),
      };
      let first = tokio::time::timeout(
        Duration::from_millis(1_250),
        fetch(&client, &session, "first"),
      )
      .await;
      let next_client = reqwest::Client::new();
      let second = tokio::time::timeout(
        Duration::from_secs(1),
        fetch(&next_client, &session, "second"),
      )
      .await;
      server.join().unwrap();

      assert!(matches!(first, Ok(Err(_))));
      assert!(
        matches!(second, Ok(Ok(DesktopStatus { client_notifications: true, .. }))),
        "second={second:?}"
      );
    });
  }

}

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
    /// 宿主说：这一轮是**用户自己叫停的**（按停止、归档会话），不是它自己失败的。
    /// 缺席就是"不是中止"，旧版本后台服务发不出这一格。
    #[serde(default)]
    stopped: bool,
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
        stopped,
      } => {
        let before = previous.get(&session_id).cloned();
        /*
         * **表里没有这条会话时，也要把它记下来。**
         *
         * 从前这一整段挂在 `if let Some(after)` 里：`previous` 认不出的会话，状态包
         * 被原样丢掉，连 `insert` 也一并跳过——于是那条会话**永远**进不了表，此后每一次
         * 转换都被丢。而 `previous` 只由连接时的快照与 `session` 信封填充，
         * `ToposHost.adoptIfOnDisk` 把磁盘上恢复的会话接回内存表时不广播 `session`。
         * 合起来就是：用户打开昨天的对话发一句话，这条会话此后一条通知都收不到——
         * 恰恰是"长时间后台任务"最常见的形态。
         *
         * 记下它不会凭空造出一条通知：第一条转换缺少可信的前一相位，这里不发；而适配
         * 后到来的第一条必然是 `running` 或 `queued`（run driver 与队列泵），两者本来
         * 就不产生通知。从第二条起一切照常。
         */
        let mut after = match before.clone() {
          Some(mut status) => {
            status.phase = phase;
            status
          }
          None => SessionStatus {
            session_id: session_id.clone(),
            phase,
            title: None,
          },
        };
        /*
         * **先判要不要发，再去取标题。**
         *
         * `fetch` 是一次 HTTP 往返（最长到 `STATUS_FETCH_TIMEOUT`），而它就 `await`
         * 在读取信封的这个循环里——这期间一条信封都读不进来，对面 `/desktop-status`
         * 还要按会话扫盘。从前它对**每一条**状态包都跑一次，包括压根产不出通知的
         * `idle → running`。多条会话同时排空队列时，事件流就堆在这些往返后面。
         */
        let title = before
          .as_ref()
          .and_then(|before| notice_title_for(before, &after, reason.as_deref(), stopped));
        if let Some(title) = title {
          // 焦点必须在**事件发生的这一刻**读：用户在前台看着任务跑完再切走，
          // 回来不该收到一条「任务已完成」。
          let foreground = window_in_foreground(app);
          if let Ok(current) = fetch(client, session, &session_id).await {
            enabled = current.client_notifications;
            if let Some(fresh) = current.sessions.into_iter().find(|one| one.session_id == session_id)
            {
              after.title = fresh.title;
            }
          }
          if enabled && !foreground && delivery_allowed().await {
            deliver(
              app,
              Notice {
                title,
                body: notice_body_of(&after),
              },
            );
          }
        }
        previous.insert(session_id, after);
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

/**
 * 系统层面**有没有明确拒绝过**。
 *
 * 读不出来时**照发**：一次读取失败不该把这条能力静默关掉，那正是它最坏的失效形态。
 */
async fn delivery_allowed() -> bool {
  match super::system_preferences::notification_permission().await {
    Ok(permission) => super::system_preferences::notification_delivery_allowed(permission),
    Err(_) => true,
  }
}

fn deliver(app: &AppHandle, notice: Notice) {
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

fn notice_title_for(
  before: &SessionStatus,
  after: &SessionStatus,
  failure_reason: Option<&str>,
  stopped: bool,
) -> Option<&'static str> {
  /*
   * **用户自己按的停止，不是失败。**
   *
   * 宿主把 `interrupted` 收敛成一句「运行已中止。」放进 `reason`，而下面第一条分支
   * 只看 `reason` 有没有——于是用户按下停止、或归档一条还活着的会话，都会弹出一条
   * 标题为「任务失败」的系统通知：向一个正看着屏幕的人，报告一件他自己刚做完的事，
   * 还报错了名字。走到这里的判据是宿主给的 `stopped`，不是对那句话做文本嗅探。
   */
  if stopped {
    return None;
  }
  match (after.phase.as_str(), failure_reason.is_some()) {
    ("idle", true) if active(&before.phase) => Some("任务失败"),
    ("needs-input", _) if before.phase != "needs-input" => Some("等待您的确认"),
    ("error", _) if before.phase != "error" => Some("任务失败"),
    ("idle", false) if active(&before.phase) => Some("任务已完成"),
    _ => None,
  }
}

fn notice_body_of(status: &SessionStatus) -> String {
  status
    .title
    .as_deref()
    .map(str::trim)
    .filter(|value| !value.is_empty())
    .unwrap_or(&status.session_id)
    .to_string()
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
      notice_title_for(&session("running"), &session("idle"), None, false),
      Some("任务已完成")
    );
    assert_eq!(
      notice_title_for(&session("idle"), &session("needs-input"), None, false),
      Some("等待您的确认")
    );
    assert_eq!(
      notice_title_for(&session("running"), &session("error"), None, false),
      Some("任务失败")
    );
    assert_eq!(
      notice_title_for(&session("idle"), &session("idle"), None, false),
      None
    );
  }

  #[test]
  fn 完成通知要求上一状态处于活动中() {
    assert_eq!(
      notice_title_for(&session("error"), &session("idle"), None, false),
      None
    );
    assert_eq!(
      notice_title_for(&session("idle"), &session("idle"), None, false),
      None
    );
  }

  #[test]
  fn 宿主以_idle_加原因收尾时生成失败通知() {
    assert_eq!(
      notice_title_for(&session("running"), &session("idle"), Some("模型请求失败"), false),
      Some("任务失败")
    );
  }

  /**
   * **用户自己按的停止不发通知。**
   *
   * 宿主把中止也收敛成一句原因放进 `reason`，只看"有没有原因"会把它读成失败——
   * 用户按下停止，屏幕上弹出「任务失败」。归档一条还活着的会话是同一条路。
   */
  #[test]
  fn 用户主动中止不产生通知() {
    assert_eq!(
      notice_title_for(&session("running"), &session("idle"), Some("运行已中止。"), true),
      None
    );
    assert_eq!(
      notice_title_for(&session("running"), &session("idle"), None, true),
      None
    );
  }

  #[test]
  fn 状态信封保留宿主失败原因() {
    let envelope: Envelope = serde_json::from_str(
      r#"{"type":"status","sessionId":"s1","phase":"idle","reason":"模型请求失败"}"#,
    )
    .unwrap();
    let Envelope::Status { reason, stopped, .. } = envelope else {
      panic!("应解析为状态信封");
    };
    assert_eq!(reason.as_deref(), Some("模型请求失败"));
    assert!(!stopped);
  }

  #[test]
  fn 状态信封保留宿主的中止标记() {
    let envelope: Envelope = serde_json::from_str(
      r#"{"type":"status","sessionId":"s1","phase":"idle","reason":"运行已中止。","stopped":true}"#,
    )
    .unwrap();
    let Envelope::Status { stopped, .. } = envelope else {
      panic!("应解析为状态信封");
    };
    assert!(stopped);
  }

  #[test]
  fn 通知正文优先使用任务标题() {
    assert_eq!(notice_body_of(&session("idle")), "月度报告");
  }

  #[test]
  fn 没有标题时通知正文退回会话标识() {
    let mut untitled = session("idle");
    untitled.title = Some("   ".into());
    assert_eq!(notice_body_of(&untitled), "s1");
    untitled.title = None;
    assert_eq!(notice_body_of(&untitled), "s1");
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

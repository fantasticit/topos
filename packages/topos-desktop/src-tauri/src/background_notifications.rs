use std::collections::HashMap;
use std::time::Duration;

use futures_util::StreamExt;
use serde::Deserialize;
use tauri::{AppHandle, Manager};
#[cfg(not(target_os = "macos"))]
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
  /// 点通知时打开这条任务要用。旧版本后台服务不带这一格，缺席即通知只把应用叫到前台。
  #[serde(default)]
  workspace_id: Option<String>,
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
  /// 点击后打开哪条任务（工作区、任务）。
  target: Option<(String, String)>,
}

/// 通知点开后去哪：两样标识都在才算数，缺一样就只把应用叫到前台。
fn target_of(status: &SessionStatus) -> Option<(String, String)> {
  status
    .workspace_id
    .clone()
    .filter(|id| !id.is_empty())
    .map(|workspace_id| (workspace_id, status.session_id.clone()))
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
  // **不许走代理**：目标永远是 `127.0.0.1`，而请求头里带着会话凭证。理由写在
  // `daemon::loopback_client` 上。
  let client = super::daemon::loopback_client();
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
            workspace_id: None,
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
          // 无法核对任务偏好时不投递，避免断连时沿用另一任务的通知设置。
          enabled = false;
          if let Ok(current) = fetch(client, session, &session_id).await {
            enabled = current.client_notifications;
            if let Some(fresh) = current.sessions.into_iter().find(|one| one.session_id == session_id)
            {
              after.title = fresh.title;
              if fresh.workspace_id.is_some() {
                after.workspace_id = fresh.workspace_id;
              }
            }
          }
          if enabled {
            let claim = super::lifecycle::control_call(app, "desktop.notifications.claim", serde_json::json!({
              "sessionId": session_id, "phase": after.phase, "foreground": foreground
            })).await;
            if let Ok(claim) = claim {
              if claim.get("deliver").and_then(|v| v.as_bool()) == Some(true) {
                let body = claim.get("body").and_then(|v| v.as_str()).unwrap_or("请返回应用查看任务状态。").to_string();
                deliver(app, Notice { title, body, target: target_of(&after) });
              }
            }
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

#[cfg(target_os = "macos")]
fn deliver(app: &AppHandle, notice: Notice) {
  // 系统回执未返回时，继续读取后续状态并判断对应的窗口焦点。
  let app = app.clone();
  tauri::async_runtime::spawn(async move {
    if let Err(error) =
      super::macos_notifications::deliver(&app, notice.title, notice.body, notice.target).await
    {
      super::log_line(&app, &format!("[后台通知] 系统通知发送失败：{error}"));
    }
  });
}

#[cfg(not(target_os = "macos"))]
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
    .unwrap_or("打开梅莉查看任务状态。")
    .to_string()
}

fn active(phase: &str) -> bool {
  matches!(phase, "running" | "queued" | "needs-input")
}

#[cfg(test)]
mod tests {
  use super::*;

  /** 一次 `accept` 最多等这么久。够慢机器上的一次本机连接，又远小于挂死。 */
  const ACCEPT_BUDGET: Duration = Duration::from_secs(5);

  /// 收一条连接；`budget` 内没等到就认输返回 `None`，绝不无限期阻塞。
  fn accept_within(listener: &std::net::TcpListener, budget: Duration) -> Option<std::net::TcpStream> {
    let deadline = std::time::Instant::now() + budget;
    loop {
      match listener.accept() {
        Ok((socket, _)) => {
          socket.set_nonblocking(false).ok()?;
          return Some(socket);
        }
        // 轮询 tick，不是"睡一会儿再断言"：判据是上面那个 deadline。
        Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
          if std::time::Instant::now() >= deadline {
            return None;
          }
          std::thread::sleep(Duration::from_millis(10));
        }
        Err(_) => return None,
      }
    }
  }

  fn session(phase: &str) -> SessionStatus {
    SessionStatus {
      session_id: "s1".into(),
      phase: phase.into(),
      title: Some("  月度报告  ".into()),
      workspace_id: Some("w1".into()),
    }
  }

  #[test]
  fn 宿主给出工作区时通知带上任务位置_缺席时只叫回应用() {
    let status: DesktopStatus = serde_json::from_str(
      r#"{"sessions":[{"sessionId":"s1","workspaceId":"w1","phase":"idle","title":"报告"}],"clientNotifications":true}"#,
    )
    .unwrap();
    assert_eq!(target_of(&status.sessions[0]), Some(("w1".into(), "s1".into())));
    let legacy: DesktopStatus = serde_json::from_str(
      r#"{"sessions":[{"sessionId":"s1","phase":"idle"}],"clientNotifications":true}"#,
    )
    .unwrap();
    assert_eq!(target_of(&legacy.sessions[0]), None);
    let mut blank = session("idle");
    blank.workspace_id = Some(String::new());
    assert_eq!(target_of(&blank), None);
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
  fn 没有标题时通知仍可读且不显示内部标识() {
    let mut untitled = session("idle");
    untitled.title = Some("   ".into());
    let body = notice_body_of(&untitled);
    assert!(!body.trim().is_empty());
    assert!(!body.contains(&untitled.session_id));
    untitled.title = None;
    let body = notice_body_of(&untitled);
    assert!(!body.trim().is_empty());
    assert!(!body.contains(&untitled.session_id));
  }

  #[test]
  fn 状态补取挂起超时后仍能处理下一次补取() {
    use std::io::{Read, Write};

    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    /*
     * **两次 accept 都有上限。**
     *
     * 从前它们是裸的阻塞 `accept()`：连接一旦没到（本仓实测过一次——环境里的
     * `http_proxy` 把发往 `127.0.0.1` 的请求整个劫走了），服务端线程永远等下去，
     * 收尾的 `server.join()` 跟着挂死，这条用例便**再也不会红，只会转**。
     * 一条挂死的用例比一条红的难查得多，判据也从此说不出话。
     */
    listener.set_nonblocking(true).unwrap();
    let server = std::thread::spawn(move || {
      let Some(first) = accept_within(&listener, ACCEPT_BUDGET) else {
        return false;
      };
      std::thread::sleep(Duration::from_millis(1_500));
      drop(first);
      let Some(mut second) = accept_within(&listener, ACCEPT_BUDGET) else {
        return false;
      };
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
      true
    });

    tauri::async_runtime::block_on(async {
      let client = crate::daemon::loopback_client();
      let session = Session {
        port,
        token: "test-token".into(),
      };
      let first = tokio::time::timeout(
        Duration::from_millis(1_250),
        fetch(&client, &session, "first"),
      )
      .await;
      let next_client = crate::daemon::loopback_client();
      let second = tokio::time::timeout(
        Duration::from_secs(1),
        fetch(&next_client, &session, "second"),
      )
      .await;
      assert!(server.join().unwrap(), "补取请求没有到达本机监听端口");

      assert!(matches!(first, Ok(Err(_))));
      assert!(
        matches!(second, Ok(Ok(DesktopStatus { client_notifications: true, .. }))),
        "second={second:?}"
      );
    });
  }

}

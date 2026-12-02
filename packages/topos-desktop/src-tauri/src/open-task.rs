//! 独立窗口（菜单栏摘要、内容窗）请主窗口打开任务：只转交任务位置，不建任何窗口。
use tauri::{AppHandle, Manager};

fn valid_location(workspace_id: &str, session_id: &str) -> bool {
  !workspace_id.is_empty()
    && !session_id.is_empty()
    && workspace_id.len() <= 512
    && session_id.len() <= 512
}

pub(super) fn open_task(
  app: &AppHandle,
  workspace_id: String,
  session_id: String,
) -> Result<(), String> {
  if !valid_location(&workspace_id, &session_id) {
    return Err("任务位置无效。".into());
  }
  let payload = serde_json::json!({"workspaceId": workspace_id, "sessionId": session_id});
  let main = app.get_webview_window("main").ok_or("主窗口不可用")?;
  main
    .eval(format!(
      "window.dispatchEvent(new CustomEvent('desktop-open-task', {{detail:{payload}}}))"
    ))
    .map_err(|error| error.to_string())?;
  super::show_main_window(app.clone());
  Ok(())
}

#[cfg(test)]
mod tests {
  use super::valid_location;

  #[test]
  fn 任务位置缺项或超长时拒收() {
    assert!(valid_location("w1", "s1"));
    assert!(!valid_location("", "s1"));
    assert!(!valid_location("w1", ""));
    assert!(valid_location(&"w".repeat(512), "s1"));
    assert!(!valid_location(&"w".repeat(513), "s1"));
    assert!(!valid_location("w1", &"s".repeat(513)));
  }
}

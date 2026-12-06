//! 深链接：外部工具、文档、即时消息里的一条链接把用户带到某条任务或某页设置。
//!
//! 只认两种形状，其余一律忽略（不报错、不弹窗——一条来路不明的链接不该能在用户面前
//! 制造任何动静）：
//!
//! - `topos://task/<工作区>/<任务>`
//! - `topos://settings[/<页面>[/<分区>]]`
//!
//! 标识按百分号编码解码后再校验；页面与分区只收小写字母、数字与连字符，具体是哪一页
//! 由界面按现有导航回落（不认识的页面落到第一页）。
//!
//! 链接从三处进来：macOS 由系统以「打开 URL」事件送达（`RunEvent::Opened`）；
//! Windows / Linux 冷启动时在命令行参数里，已有实例时由单实例插件转来第二个进程的参数。
use super::open_task::Navigation;

pub(super) const SCHEME: &str = "topos";
const ID_LIMIT: usize = 512;
const NAME_LIMIT: usize = 64;

/// 解析一条链接；不是本应用认得的形状即 `None`。
pub(super) fn parse(raw: &str) -> Option<Navigation> {
  let url = tauri::Url::parse(raw.trim()).ok()?;
  if !url.scheme().eq_ignore_ascii_case(SCHEME) {
    return None;
  }
  let segments: Vec<String> = url
    .path_segments()
    .map(|parts| parts.filter(|part| !part.is_empty()).map(decoded).collect::<Option<_>>())
    .unwrap_or(Some(Vec::new()))?;
  match (url.host_str()?, segments.as_slice()) {
    ("task", [workspace_id, session_id]) if valid_id(workspace_id) && valid_id(session_id) => {
      Some(Navigation::Task {
        workspace_id: workspace_id.clone(),
        session_id: session_id.clone(),
      })
    }
    ("settings", rest) if rest.len() <= 2 && rest.iter().all(|one| valid_name(one)) => {
      Some(Navigation::Settings {
        pane: rest.first().cloned(),
        section: rest.get(1).cloned(),
      })
    }
    _ => None,
  }
}

/// 命令行参数里第一条认得的链接（参数里还会有程序路径、`--background` 一类开关）。
pub(super) fn from_args<I: IntoIterator<Item = String>>(args: I) -> Option<Navigation> {
  args.into_iter().find_map(|arg| parse(&arg))
}

fn decoded(segment: &str) -> Option<String> {
  let bytes = segment.as_bytes();
  let mut out = Vec::with_capacity(bytes.len());
  let mut index = 0;
  while index < bytes.len() {
    if bytes[index] == b'%' {
      let hex = segment.get(index + 1..index + 3)?;
      out.push(u8::from_str_radix(hex, 16).ok()?);
      index += 3;
    } else {
      out.push(bytes[index]);
      index += 1;
    }
  }
  String::from_utf8(out).ok()
}

fn valid_id(value: &str) -> bool {
  !value.is_empty()
    && value.len() <= ID_LIMIT
    && value != "."
    && value != ".."
    && !value.chars().any(|one| one == '/' || one == '\\' || one.is_control())
}

fn valid_name(value: &str) -> bool {
  !value.is_empty()
    && value.len() <= NAME_LIMIT
    && value.chars().all(|one| one.is_ascii_lowercase() || one.is_ascii_digit() || one == '-')
}

/// Windows：把链接协议登记到当前用户名下，指向这个可执行文件。开发构建不登记，
/// 免得改写用户正在使用的发行版入口。失败只记日志——它不影响应用本身。
#[cfg(target_os = "windows")]
pub(super) fn register(app: &tauri::AppHandle) {
  use winreg::enums::HKEY_CURRENT_USER;
  use winreg::RegKey;
  if cfg!(debug_assertions) {
    return;
  }
  let result = (|| -> std::io::Result<()> {
    let executable = std::env::current_exe()?;
    let name = app.config().product_name.clone().unwrap_or_else(|| "Topos".into());
    let classes = RegKey::predef(HKEY_CURRENT_USER);
    let (root, _) = classes.create_subkey(format!("Software\\Classes\\{SCHEME}"))?;
    root.set_value("", &format!("URL:{name}"))?;
    root.set_value("URL Protocol", &"")?;
    let (command, _) = root.create_subkey("shell\\open\\command")?;
    command.set_value("", &format!("\"{}\" \"%1\"", executable.display()))?;
    Ok(())
  })();
  if let Err(error) = result {
    super::log_line(app, &format!("[链接] 登记链接协议失败：{error}"));
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn 任务链接解出工作区与任务() {
    assert_eq!(
      parse("topos://task/w1/s1"),
      Some(Navigation::Task { workspace_id: "w1".into(), session_id: "s1".into() })
    );
    assert_eq!(
      parse("TOPOS://task/%E5%B7%A5%E4%BD%9C%E5%8C%BA/s-1/"),
      Some(Navigation::Task { workspace_id: "工作区".into(), session_id: "s-1".into() })
    );
  }

  #[test]
  fn 设置链接可带页面与分区() {
    assert_eq!(parse("topos://settings"), Some(Navigation::Settings { pane: None, section: None }));
    assert_eq!(
      parse("topos://settings/model"),
      Some(Navigation::Settings { pane: Some("model".into()), section: None })
    );
    assert_eq!(
      parse("topos://settings/auxiliary/title-generation"),
      Some(Navigation::Settings {
        pane: Some("auxiliary".into()),
        section: Some("title-generation".into())
      })
    );
  }

  #[test]
  fn 未知或非法链接一律忽略() {
    for raw in [
      "",
      "not a url",
      "https://127.0.0.1/task/w1/s1",
      "topos://unknown/w1/s1",
      "topos://task/w1",
      "topos://task/w1/s1/extra",
      "topos://task/../s1",
      "topos://task/w1/%2F..",
      "topos://task/w1/%ZZ",
      "topos://task/w1/%FF",
      "topos://settings/Model",
      "topos://settings/a/b/c",
      "topos://settings/<script>",
    ] {
      assert_eq!(parse(raw), None, "{raw}");
    }
    assert_eq!(parse(&format!("topos://task/w1/{}", "s".repeat(513))), None);
  }

  #[test]
  fn 命令行参数里只取认得的链接() {
    let args = ["/Applications/app", "--background", "topos://bad", "topos://task/w1/s1"];
    assert_eq!(
      from_args(args.map(String::from)),
      Some(Navigation::Task { workspace_id: "w1".into(), session_id: "s1".into() })
    );
    assert_eq!(from_args(["/Applications/app".to_string()]), None);
  }
}

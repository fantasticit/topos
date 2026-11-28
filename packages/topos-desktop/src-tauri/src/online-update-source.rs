//! 分发配置决定发布源；客户端不持有发布令牌。
use serde_json::Value;
use std::time::Duration;

pub fn endpoint(brand: &Value, beta: bool, tag: Option<&str>) -> Result<String, String> {
  if let Some(endpoint) = brand["updateEndpoint"].as_str() {
    return Ok(endpoint.to_string());
  }
  let repository = brand["releaseRepository"].as_str()
    .or_else(|| brand["repositoryUrl"].as_str()).ok_or("发行仓库未配置，请联系管理员。")?;
  let repository = repository.trim_end_matches('/');
  Ok(if beta {
    format!("{repository}/releases/download/{}/latest.json", tag.ok_or("发行版本无效，请重新检查。")?)
  } else {
    format!("{repository}/releases/latest/download/latest.json")
  })
}
fn http_failure(status: u16, remaining: Option<&str>, retry: bool) -> Option<(&'static str, &'static str)> {
  match status {
    429 => Some(("rate-limit", "发布服务请求次数已达上限，请稍后重新检查，或打开发布页手动下载。")),
    403 if remaining == Some("0") || retry => Some(("rate-limit", "发布服务请求次数已达上限，请稍后重新检查，或打开发布页手动下载。")),
    403 | 404 => Some(("source-unavailable", "无法访问发布源。请确认发布仓库可公开访问，或联系管理员。")),
    200..=299 => None,
    _ => Some(("source-unavailable", "发布源暂不可用，请稍后重新检查，或打开发布页手动下载。")),
  }
}
/// 更新库不保留失败响应头；预检保留 HTTP 类别，随后仍由更新库验证清单及签名。
pub async fn inspect(endpoint: &str) -> Result<(), (&'static str, &'static str)> {
  let response = reqwest::Client::builder().https_only(true).timeout(Duration::from_secs(30))
    .build().map_err(|_| ("network", "无法连接更新服务器，请检查网络后重新检查。"))?
    .get(endpoint).send().await
    .map_err(|_| ("network", "无法连接更新服务器，请检查网络后重新检查。"))?;
  match http_failure(response.status().as_u16(), response.headers().get("x-ratelimit-remaining").and_then(|v| v.to_str().ok()), response.headers().contains_key("retry-after")) {
    Some(error) => Err(error),
    None => Ok(()),
  }
}
pub fn updater_failure(error: &tauri_plugin_updater::Error) -> (&'static str, &'static str) {
  use tauri_plugin_updater::Error;
  match error {
    Error::TargetNotFound(_) | Error::TargetsNotFound(_) => ("no-platform-asset", "签名更新尚无适用于此系统的安装包，请打开发布页查看其他安装方式。"),
    Error::Minisign(_) | Error::Base64(_) | Error::SignatureUtf8(_) => ("verification", "更新签名校验失败，请重新检查并下载，或联系管理员。"),
    Error::Reqwest(_) | Error::Network(_) => ("network", "更新连接或下载中断，请检查网络后重新检查。"),
    _ => ("invalid-response", "签名更新数据无效，请打开发布页或联系管理员。"),
  }
}
#[cfg(test)]
mod tests {
  use super::*;
  use serde_json::json;
  #[test]
  fn 独立发行源和签名端点优先于源码仓库() {
    let mut brand = json!({"repositoryUrl":"https://github.com/a/source", "releaseRepository":"https://github.com/a/public/"});
    assert_eq!(endpoint(&brand, false, None).unwrap(), "https://github.com/a/public/releases/latest/download/latest.json");
    assert_eq!(endpoint(&brand, true, Some("v2.0.0-beta.1")).unwrap(), "https://github.com/a/public/releases/download/v2.0.0-beta.1/latest.json");
    brand["updateEndpoint"] = json!("https://127.0.0.1/latest.json");
    assert_eq!(endpoint(&brand, true, None).unwrap(), "https://127.0.0.1/latest.json");
    assert_eq!(endpoint(&json!({"repositoryUrl":"https://github.com/a/source"}), false, None).unwrap(), "https://github.com/a/source/releases/latest/download/latest.json");
  }
  #[test]
  fn 私有源和限流不能误报为断网() {
    assert_eq!(http_failure(404, None, false).unwrap().0, "source-unavailable");
    assert_eq!(http_failure(403, None, false).unwrap().0, "source-unavailable");
    assert_eq!(http_failure(403, Some("0"), false).unwrap().0, "rate-limit");
    assert_eq!(http_failure(403, None, true).unwrap().0, "rate-limit");
    assert_eq!(http_failure(429, None, false).unwrap().0, "rate-limit");
    assert!(http_failure(200, None, false).is_none());
  }
}

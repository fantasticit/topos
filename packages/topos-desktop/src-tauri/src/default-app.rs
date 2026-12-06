//! 「用默认应用打开」：页面交来一份文件内容，壳把它写成缓存目录里的一份**副本**，
//! 再交给系统默认应用。
//!
//! ## 为什么是副本、为什么在缓存目录
//!
//! 预览栏手上只有内容，不一定有盘上的原件（产物可能住在对象库里）。写副本让这条路
//! 对任何来源都成立；副本设为只读，免得用户在外部应用里改了、以为改的是原件。
//!
//! ## 闸为什么在 Rust 里
//!
//! 与 `open_external` 同一条理由：页面上跑着与本应用同权限的插件 UI。名字与扩展名
//! 都由页面给出，因此**只取名字最后一段、扩展名过白名单、写入点必须落在副本根目录
//! 之下**，三道都在页面够不着的地方判。可执行与脚本类后缀不在白名单里——这条命令
//! 不能成为「把一段字节写到盘上再运行」的路。
use std::io::Write;
use std::path::{Path, PathBuf};

/// 交给默认应用的文档、表格、演示、图片、音视频与纯文本。
const OPENABLE_EXTENSIONS: &[&str] = &[
  "pdf", "doc", "docx", "rtf", "odt", "pages", "xls", "xlsx", "csv", "tsv", "ods", "numbers", "ppt", "pptx", "odp",
  "key", "txt", "md", "log", "json", "xml", "yaml", "yml", "png", "jpg", "jpeg", "gif", "webp", "bmp", "tif",
  "tiff", "heic", "mp3", "m4a", "aac", "wav", "flac", "ogg", "mp4", "m4v", "mov", "webm",
];

const COPIES_DIRECTORY: &str = "opened-copies";
const MAX_NAME_BYTES: usize = 255;
/// 名字与内容装在同一段原始字节里：前 4 字节是名字长度（大端），随后是 UTF-8 名字，余下是内容。
const NAME_LENGTH_BYTES: usize = 4;

/// 拆开页面交来的那一段字节。
pub(super) fn split_payload(body: &[u8]) -> Result<(String, &[u8]), String> {
  let Some((length, rest)) = body.split_first_chunk::<NAME_LENGTH_BYTES>() else {
    return Err("打开请求不完整。".into());
  };
  let length = u32::from_be_bytes(*length) as usize;
  if length == 0 || length > rest.len() || length > MAX_NAME_BYTES * 4 {
    return Err("打开请求不完整。".into());
  }
  let (name, content) = rest.split_at(length);
  let name = std::str::from_utf8(name).map_err(|_| "文件名称不可读取。".to_string())?;
  Ok((name.to_string(), content))
}

/// 名字只取最后一段，并且必须带着白名单里的扩展名。
pub(super) fn copy_name(name: &str) -> Result<String, String> {
  let leaf = name.rsplit(['/', '\\']).next().unwrap_or("").trim();
  let forbidden = |character: char| character.is_control() || matches!(character, ':' | '*' | '?' | '"' | '<' | '>' | '|');
  if leaf.is_empty() || leaf.starts_with('.') || leaf.len() > MAX_NAME_BYTES || leaf.chars().any(forbidden) {
    return Err("文件名称不受支持。".into());
  }
  let extension = leaf.rsplit_once('.').map(|(_, extension)| extension.to_ascii_lowercase());
  match extension {
    Some(extension) if OPENABLE_EXTENSIONS.contains(&extension.as_str()) => Ok(leaf.to_string()),
    _ => Err("这种类型的文件不能交给默认应用打开。".into()),
  }
}

/// 在 `cache_root/opened-copies/<随机目录>/` 下写一份只读副本，回它的路径。
pub(super) fn write_copy(cache_root: &Path, name: &str, content: &[u8]) -> Result<PathBuf, String> {
  let name = copy_name(name)?;
  let root = cache_root.join(COPIES_DIRECTORY);
  std::fs::create_dir_all(&root).map_err(|error| format!("无法准备副本目录：{error}"))?;
  let root = root.canonicalize().map_err(|error| format!("无法准备副本目录：{error}"))?;
  let directory = tempfile::Builder::new()
    .prefix("copy-")
    .tempdir_in(&root)
    .map_err(|error| format!("无法准备副本目录：{error}"))?
    .keep();
  let target = directory.join(&name);
  // 名字已剥到最后一段，这一道是兜底：写入点的上级必须正是刚建的那个目录，且在副本根之下。
  let parent = target.parent().map(Path::to_path_buf).unwrap_or_default();
  if parent != directory || !parent.canonicalize().map(|path| path.starts_with(&root)).unwrap_or(false) {
    return Err("文件名称不受支持。".into());
  }
  let mut file = std::fs::OpenOptions::new()
    .write(true)
    .create_new(true)
    .open(&target)
    .map_err(|error| format!("无法写入副本：{error}"))?;
  file.write_all(content).and_then(|_| file.sync_all()).map_err(|error| format!("无法写入副本：{error}"))?;
  drop(file);
  let mut permissions = std::fs::metadata(&target).map_err(|error| error.to_string())?.permissions();
  permissions.set_readonly(true);
  std::fs::set_permissions(&target, permissions).map_err(|error| format!("无法写入副本：{error}"))?;
  Ok(target)
}

#[cfg(test)]
mod tests {
  use super::*;

  fn payload(name: &str, content: &[u8]) -> Vec<u8> {
    let mut body = (name.len() as u32).to_be_bytes().to_vec();
    body.extend_from_slice(name.as_bytes());
    body.extend_from_slice(content);
    body
  }

  #[test]
  fn 拆出名字与内容() {
    let body = payload("周报.xlsx", b"PK\x03\x04");
    let (name, content) = split_payload(&body).unwrap();
    assert_eq!(name, "周报.xlsx");
    assert_eq!(content, b"PK\x03\x04");
    assert!(split_payload(&[0, 0, 0]).is_err());
    assert!(split_payload(&[0, 0, 0, 9, b'a']).is_err());
  }

  #[test]
  fn 名字只取最后一段且扩展名过白名单() {
    assert_eq!(copy_name("../../etc/报告.docx").unwrap(), "报告.docx");
    assert_eq!(copy_name("a\\b\\Weekly.XLSX").unwrap(), "Weekly.XLSX");
    for rejected in ["run.sh", "app.exe", "page.html", "script.command", "noext", "..", ".hidden.pdf", "a:b.pdf", ""] {
      assert!(copy_name(rejected).is_err(), "{rejected} 应被拒绝");
    }
  }

  #[test]
  fn 副本写在缓存根之下且只读() {
    let cache = tempfile::tempdir().unwrap();
    let path = write_copy(cache.path(), "../../escape/周报.xlsx", b"content").unwrap();
    let root = cache.path().join(COPIES_DIRECTORY).canonicalize().unwrap();
    assert!(path.canonicalize().unwrap().starts_with(&root));
    assert_eq!(path.file_name().unwrap(), "周报.xlsx");
    assert_eq!(std::fs::read(&path).unwrap(), b"content");
    assert!(std::fs::metadata(&path).unwrap().permissions().readonly());
    let again = write_copy(cache.path(), "周报.xlsx", b"second").unwrap();
    assert_ne!(again, path);
    assert!(write_copy(cache.path(), "run.sh", b"#!/bin/sh").is_err());
  }
}

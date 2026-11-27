//! 原生文件操作只使用用户刚在系统对话框选择的目标，不接受渲染层指定写入路径。
use std::io::{Read, Write};
use std::path::PathBuf;
use tauri::AppHandle;
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;

const MAX_TEXT_BYTES: u64 = 32 * 1024 * 1024;

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct TextFile {
  name: String,
  text: String,
}

pub(super) fn read_json(app: &AppHandle) -> Result<Option<TextFile>, String> {
  let Some(chosen) = app
    .dialog()
    .file()
    .add_filter("JSON", &["json"])
    .blocking_pick_file()
  else {
    return Ok(None);
  };
  let path = chosen.into_path().map_err(|error| error.to_string())?;
  let file = std::fs::File::open(&path).map_err(|error| error.to_string())?;
  if !file
    .metadata()
    .map_err(|error| error.to_string())?
    .is_file()
  {
    return Err("请选择普通 JSON 文件。".into());
  }
  let mut bytes = Vec::new();
  file
    .take(MAX_TEXT_BYTES + 1)
    .read_to_end(&mut bytes)
    .map_err(|error| error.to_string())?;
  if bytes.len() as u64 > MAX_TEXT_BYTES {
    return Err("文件超过 32 MiB。请减少内容后重试。".into());
  }
  let text = String::from_utf8(bytes).map_err(|_| "文件不是有效的 UTF-8 文本。".to_string())?;
  Ok(Some(TextFile {
    name: path
      .file_name()
      .ok_or("文件名称不可读取")?
      .to_string_lossy()
      .into_owned(),
    text,
  }))
}

pub(super) fn save_text(app: &AppHandle, name: String, text: String) -> Result<bool, String> {
  if text.len() as u64 > MAX_TEXT_BYTES || name.is_empty() || name.contains(['/', '\\', '\0']) {
    return Err("导出文件名称或大小不受支持。".into());
  }
  let Some(chosen) = app
    .dialog()
    .file()
    .set_file_name(&name)
    .blocking_save_file()
  else {
    return Ok(false);
  };
  let path = chosen.into_path().map_err(|error| error.to_string())?;
  // 不覆盖现有内容；选择已有文件时返回错误，用户可换名重试。
  let mut options = std::fs::OpenOptions::new();
  options.write(true).create_new(true);
  #[cfg(unix)]
  {
    use std::os::unix::fs::OpenOptionsExt;
    options.mode(0o600);
  }
  let mut file = options
    .open(&path)
    .map_err(|error| format!("无法创建导出文件，请选择新文件名：{error}"))?;
  if let Err(error) = file
    .write_all(text.as_bytes())
    .and_then(|_| file.sync_all())
  {
    drop(file);
    let _ = std::fs::remove_file(path);
    return Err(format!("导出未完成，请检查磁盘空间与目录权限：{error}"));
  }
  Ok(true)
}

pub(super) fn open_directory(app: &AppHandle, path: String, parent: bool) -> Result<(), String> {
  let path = PathBuf::from(path);
  if !path.is_absolute() {
    return Err("请选择完整的本机目录路径。".into());
  }
  let path = if parent {
    path.parent().ok_or("日志目录不可读取")?.to_path_buf()
  } else {
    path
  };
  let path = path.canonicalize().map_err(|error| error.to_string())?;
  if !path.is_dir() {
    return Err("该位置不是可打开的目录。".into());
  }
  app
    .opener()
    .open_path(path.to_string_lossy().into_owned(), None::<&str>)
    .map_err(|error| error.to_string())
}

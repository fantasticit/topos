//! **后台服务 stderr 的落点。**
//!
//! 它的排障日志（`health/log.ts`）要到装配开始才接上；在那之前卡住，或者 Node 自身报错
//! （走原生路径写 stderr，`captureStderr` 接不到），接 `null` 时都不留任何痕迹。

use std::path::Path;
use std::process::Stdio;

/// 落点文件名。
pub const HOST_CONSOLE_FILENAME: &str = "host-console.log";

/**
 * 给这一次拉起准备 stderr 的落点；上一次的挪成 `.1`。
 *
 * **接文件，不接管道**：管道要有人一直读，且壳退出后那一头会拿到 `EPIPE`；文件都没有
 * 这个问题，后台服务活过壳也照常写。每次拉起从空文件开始，盘上最多留两次拉起的内容。
 * 代价是一次运行期间不轮转，而它的日常 stderr 只有启动与出错时的少数几行。
 *
 * 开不出来时退回 `null`：诊断不是拉起的前提。
 */
pub fn host_console_stdio(dir: &Path) -> Stdio {
  if std::fs::create_dir_all(dir).is_err() {
    return Stdio::null();
  }
  let path = dir.join(HOST_CONSOLE_FILENAME);
  let _ = std::fs::rename(&path, dir.join(format!("{HOST_CONSOLE_FILENAME}.1")));
  std::fs::File::create(&path).map_or_else(|_| Stdio::null(), Stdio::from)
}

#[cfg(all(test, unix))]
mod tests {
  use super::*;

  /// 判据落在**子进程写的字节真的到了盘上**：这正是接 `null` 时丢掉的东西。
  #[test]
  fn 子进程的_stderr_落进文件_上一次的留作备份() {
    let dir = std::env::temp_dir().join(format!("topos-host-console-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    for text in ["第一次", "第二次"] {
      let status = std::process::Command::new("sh")
        .arg("-c")
        .arg(format!("echo {text} >&2"))
        .stderr(host_console_stdio(&dir))
        .status()
        .expect("起不来 sh");
      assert!(status.success());
    }

    let current = std::fs::read_to_string(dir.join(HOST_CONSOLE_FILENAME)).expect("读当前这份");
    let previous =
      std::fs::read_to_string(dir.join(format!("{HOST_CONSOLE_FILENAME}.1"))).expect("读上一份");
    let _ = std::fs::remove_dir_all(&dir);

    assert_eq!(current.trim(), "第二次");
    assert_eq!(previous.trim(), "第一次");
  }
}

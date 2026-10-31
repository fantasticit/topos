//! **壳日志每一行的时间戳**（`openspec/changes/topos-desktop-quit-and-startup-latency` Q3 / S3）。
//!
//! 纯函数与一个进程级起点，不碰 Tauri：它们与组合根无关，单独成文件才测得干净，也不再把
//! 通用的时刻格式化堆进 `lib.rs`。

use std::sync::OnceLock;
use std::time::{Duration, Instant, SystemTime};

/// 壳进程的计时起点：`run()` 第一行置上。没置上（单测里）时以第一次取用为起点。
static SHELL_STARTED: OnceLock<Instant> = OnceLock::new();

/// 置上计时起点。只有第一次生效：之后再调不会把计时拨回去。
pub fn mark_shell_started() {
  SHELL_STARTED.get_or_init(Instant::now);
}

/// 自壳启动起过了多久。
pub fn shell_elapsed() -> Duration {
  SHELL_STARTED.get_or_init(Instant::now).elapsed()
}

/**
 * 一行带时间的日志（Q3 / S3）：`wall=<UTC ISO 8601> mono=<自壳启动的毫秒> <正文>`。
 *
 * 从前 `shell.log` 一行时间都没有，Windows 上「启动或退出慢在哪」完全没有数据。`mono` 算
 * 分段耗时（不受改系统时间影响），`wall` 与后台服务那份 `daemon.log`（同样两种时间）对齐。
 */
pub fn stamp_line(line: &str, mono: Duration, wall: SystemTime) -> String {
  format!("wall={} mono={}ms {line}\n", iso_utc(wall), mono.as_millis())
}

/// UTC 的 ISO 8601（毫秒）。壳的依赖白名单是刻意收紧的，为格式化一个时刻不拖日期库进来。
fn iso_utc(at: SystemTime) -> String {
  let since = at.duration_since(SystemTime::UNIX_EPOCH).unwrap_or_default();
  let secs = since.as_secs();
  let (year, month, day) = civil_from_days((secs / 86_400) as i64);
  let rest = secs % 86_400;
  format!(
    "{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}.{:03}Z",
    rest / 3_600,
    rest % 3_600 / 60,
    rest % 60,
    since.subsec_millis()
  )
}

/// 自 1970-01-01 起的天数 → 公历年月日（Howard Hinnant 的 `civil_from_days`）。
fn civil_from_days(days: i64) -> (i64, u32, u32) {
  let z = days + 719_468;
  let era = z.div_euclid(146_097);
  let doe = z.rem_euclid(146_097);
  let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
  let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
  let mp = (5 * doy + 2) / 153;
  let day = (doy - (153 * mp + 2) / 5 + 1) as u32;
  let month = (if mp < 10 { mp + 3 } else { mp - 9 }) as u32;
  let year = yoe + era * 400 + i64::from(month <= 2);
  (year, month, day)
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn 日志行带墙钟与自壳启动的单调时间() {
    let wall = SystemTime::UNIX_EPOCH + Duration::from_millis(1_793_322_123_456);

    let line = stamp_line("[后台服务] 已连接", Duration::from_millis(1_234), wall);

    assert!(line.starts_with("wall=2026-10-30T01:02:03.456Z mono=1234ms "), "{line}");
    assert!(line.ends_with("[后台服务] 已连接\n"), "{line}");
  }

  #[test]
  fn 公历换算跨闰日与世纪闰年都对() {
    assert_eq!(civil_from_days(0), (1970, 1, 1));
    assert_eq!(civil_from_days(19_782), (2024, 2, 29));
    assert_eq!(civil_from_days(11_017), (2000, 3, 1));
  }
}

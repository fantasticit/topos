/**
 * Token 活动那张图上，**停在一格上说的那句话**。
 *
 * 格子怎么排、怎么定档复用 `heatmapOf`（它吃任意一本按天的账），这里只管把一格
 * 翻成人话。
 */
import type { HeatCell } from './profile-stats.js';

/** 中文读数里真实存在的两级。**万不能跳过**：一万到一亿之间全写成"亿"读不出量级。 */
const UNITS = [
  { at: 100_000_000, suffix: '亿' },
  { at: 10_000, suffix: '万' },
] as const;

/**
 * 一格的提示。
 *
 * **零那天直说"没有使用"**，不写"使用了 0 个"——后者读起来像哪里出了问题，
 * 而那一天什么都没发生是常态。
 */
export function tokenCellTitleOf(cell: HeatCell): string {
  const when = dayTextOf(cell.day);
  return cell.count === 0
    ? `${when} 没有使用`
    : `${when} 使用了 ${tokenTextOf(cell.count)} 个 Token`;
}

/**
 * `2026-07-28` → `7月28日`。
 *
 * 不摆年份：整张图只铺最近这一段（`HEATMAP_WEEKS`），年份对每一格都一样，
 * 写上去只是让这句话变长。
 */
function dayTextOf(day: string): string {
  const [, month, date] = day.split('-');
  return `${String(Number(month ?? 0))}月${String(Number(date ?? 0))}日`;
}

/**
 * 大数写成量级。
 *
 * 这一格是拿来扫一眼比大小的——`560000000` 要人在心里数位数，`5.6亿` 不用。
 * 一位小数：再多的精度在"比大小"这件事上没有用处。
 */
function tokenTextOf(count: number): string {
  for (const unit of UNITS) {
    if (count >= unit.at) {
      return `${(count / unit.at).toFixed(1)}${unit.suffix}`;
    }
  }
  return count.toLocaleString('en-US');
}

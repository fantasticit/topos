/**
 * `byteSizeTextOf`：把字节数说成人话。
 *
 * 它是这次改动里唯一一个纯函数，也是唯一一处**表驱动咬得住**的地方。此前全仓对它
 * 的唯一断言是一条走整屏渲染的 `toContain('2.0')`——把 `UNITS` 写成
 * `['B','KB','GB','MB']`、或把进位阈值从 1000 改成 100，那条断言照样绿。
 *
 * 这个数不是装饰：包里装着完整对话正文，用户要拿它判断"这份东西发不发得出去"。
 */
import { describe, expect, it } from 'vitest';

import { byteSizeTextOf } from '@/features/diagnostics/model/diagnostics-view.js';

describe('把字节数说成人话', () => {
  it('不到一档就留在原单位，**不四舍五入成 0**', () => {
    // 一份 300 字节的包显示成「0 KB」会让用户以为导出失败了，而它是一份合法的空包。
    expect(byteSizeTextOf(0)).toBe('0 B');
    expect(byteSizeTextOf(1)).toBe('1 B');
    expect(byteSizeTextOf(999)).toBe('999 B');
  });

  it('逐档进位，且单位的顺序对得上', () => {
    // 这一条钉死 `UNITS` 的**顺序**：把 GB 与 MB 写反，只有跨两档的样例分得出来。
    expect(byteSizeTextOf(1_000)).toBe('1.0 KB');
    expect(byteSizeTextOf(2_048_000)).toBe('2.0 MB');
    expect(byteSizeTextOf(1_000_000_000)).toBe('1.0 GB');
    // 顶格之后不再往上进：没有第五档，硬进会印出 `undefined`。
    expect(byteSizeTextOf(2_500_000_000_000)).toBe('2500.0 GB');
  });

  it('保留一位小数，让相邻的两个量级分得开', () => {
    // 取整的话 1.2 MB 与 1.9 MB 在屏幕上都是「1 MB」，而它们差着近一倍。
    expect(byteSizeTextOf(1_200_000)).toBe('1.2 MB');
    expect(byteSizeTextOf(1_900_000)).toBe('1.9 MB');
  });

  it('给不出一个数时整格不摆，**不印一个 NaN 出来**', () => {
    // 界面据空串决定不摆那一格（`ExportResult`），而不是把 `NaN B` 摆给用户看。
    expect(byteSizeTextOf(Number.NaN)).toBe('');
    expect(byteSizeTextOf(Number.POSITIVE_INFINITY)).toBe('');
    expect(byteSizeTextOf(-1)).toBe('');
  });
});

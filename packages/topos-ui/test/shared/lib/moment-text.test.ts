/**
 * **时刻的说法：当天只有时分秒，隔天补上月日。**
 *
 * 格式器从「每次调用现建」改成了模块常量（理由在 `moment-text.ts`）。这一组钉住的是
 * 改动前后逐字不变的那两种形态，以及「同一天」判在本地日历上、不是按 24 小时算。
 */
import { describe, expect, it } from 'vitest';

import { timeTextOf } from '@/shared/lib/moment-text.js';

const at = (month: number, day: number, hour: number, minute: number, second: number) =>
  new Date(2026, month - 1, day, hour, minute, second).getTime();

describe('timeTextOf', () => {
  it('当天只摆时分秒，两位补零', () => {
    expect(timeTextOf(at(1, 5, 9, 3, 7), at(1, 5, 23, 0, 0))).toBe('09:03:07');
  });

  it('隔天补上月日', () => {
    expect(timeTextOf(at(1, 5, 23, 59, 59), at(1, 6, 0, 0, 1))).toBe('01/05 23:59:59');
  });

  it('跨年同月同日不算同一天', () => {
    expect(timeTextOf(at(1, 5, 12, 0, 0), new Date(2027, 0, 5, 12).getTime())).toBe(
      '01/05 12:00:00',
    );
  });
});

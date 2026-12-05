/**
 * 用量上限恢复时刻的结构化判定（切片 C4-1）：只断言交回的时刻与类别，不断言成句。时区显式给，
 * 不读系统时区；时刻都是字面量，不读墙钟。
 */
import { describe, expect, it } from 'vitest';

import { resetMomentOf } from '@/surface/model/reset-time.js';

const SHANGHAI = 'Asia/Shanghai';
/** 上海 2026-12-05 10:00。 */
const NOW = Date.UTC(2026, 11, 5, 2, 0);
const HOUR = 3_600_000;

describe('恢复时刻', () => {
  it('同一天、次日、同年、跨年分别归类，时分为本地时间', () => {
    expect(resetMomentOf(NOW + 5 * HOUR, NOW, SHANGHAI)).toMatchObject({
      kind: 'today',
      hour: 15,
      minute: 0,
    });
    expect(resetMomentOf(NOW + 23 * HOUR, NOW, SHANGHAI)).toMatchObject({
      kind: 'tomorrow',
      hour: 9,
    });
    expect(resetMomentOf(NOW + 3 * 24 * HOUR, NOW, SHANGHAI)).toMatchObject({
      kind: 'date',
      month: 12,
      day: 8,
    });
    expect(resetMomentOf(Date.UTC(2027, 0, 2, 7, 0), NOW, SHANGHAI)).toMatchObject({
      kind: 'full-date',
      year: 2027,
      month: 1,
      day: 2,
    });
  });

  it('向上取整到分钟，跨过午夜就算次日', () => {
    // 上海 23:59:30 → 次日 00:00。
    const lateNight = Date.UTC(2026, 11, 5, 15, 59, 30);
    expect(resetMomentOf(lateNight, NOW, SHANGHAI)).toMatchObject({
      kind: 'tomorrow',
      hour: 0,
      minute: 0,
    });
    expect(resetMomentOf(NOW + 61_000, NOW, SHANGHAI)).toMatchObject({ hour: 10, minute: 2 });
  });

  it('按目标时区的日历日比较，不按 24 小时', () => {
    // 纽约 2026-12-05 22:00 起，3 小时后是次日 01:00。
    const evening = Date.UTC(2026, 11, 6, 3, 0);
    expect(resetMomentOf(evening + 3 * HOUR, evening, 'America/New_York')).toMatchObject({
      kind: 'tomorrow',
      hour: 1,
    });
  });

  it('已到或已过不说', () => {
    expect([resetMomentOf(NOW, NOW, SHANGHAI), resetMomentOf(NOW - 1, NOW, SHANGHAI)]).toEqual([
      undefined,
      undefined,
    ]);
  });
});

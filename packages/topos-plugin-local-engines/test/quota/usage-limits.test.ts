/**
 * 用量上限登记（切片 C4-1）：登记、到点消失、下一轮成功消失、额度恢复消失，以及程序没报时刻时
 * 从额度里补。时钟注入，不读墙钟。
 */
import { describe, expect, it } from 'vitest';

import { createEngineUsageLimits } from '@/quota/usage-limits.js';

function clock(start = 1_000) {
  let now = start;
  return { now: () => now, set: (at: number) => (now = at) };
}

describe('用量上限登记', () => {
  it('带重置时刻登记后可读；到达重置时刻即消失', () => {
    const time = clock();
    const limits = createEngineUsageLimits({ now: time.now });
    limits.record('codex', 5_000);
    expect(limits.read('codex')).toEqual({ recordedAt: 1_000, resetsAt: 5_000 });
    time.set(4_999);
    expect(limits.read('codex')).toBeDefined();
    time.set(5_000);
    expect(limits.read('codex')).toBeUndefined();
  });

  it('同一引擎下一轮成功即消失；别的引擎不受影响', () => {
    const limits = createEngineUsageLimits({ now: clock().now });
    limits.record('codex', undefined);
    limits.record('claude-cli', undefined);
    limits.succeeded('codex');
    expect([limits.read('codex'), limits.read('claude-cli')?.recordedAt]).toEqual([
      undefined,
      1_000,
    ]);
  });

  it('程序没报时刻时从额度的已耗尽窗口补；额度也说不出就不带时刻', () => {
    const limits = createEngineUsageLimits({
      now: clock().now,
      quotas: { exhaustedResetsAt: (engineId) => (engineId === 'codex' ? 9_000 : undefined) },
    });
    limits.record('codex', undefined);
    limits.record('claude-cli', undefined);
    expect([limits.read('codex')?.resetsAt, limits.read('claude-cli')?.resetsAt]).toEqual([
      9_000,
      undefined,
    ]);
  });

  it('额度读数证明已恢复（晚于登记、没有窗口耗尽）即消失', () => {
    let recovered = false;
    const limits = createEngineUsageLimits({
      now: clock().now,
      quotas: { recoveredSince: (_engineId, since) => recovered && since === 1_000 },
    });
    limits.record('codex', undefined);
    expect(limits.read('codex')).toBeDefined();
    recovered = true;
    expect(limits.read('codex')).toBeUndefined();
  });
});

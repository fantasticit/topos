/**
 * 上下文用量：**不猜窗口、不猜口径**（tasks 3.5 / 3.6，design D5）。
 *
 * 这两条都是否定式的，因此断言也必须是否定式的：**没有百分比的时候，
 * 输出里一个百分号都不许有**。写成"含有绝对数值"是测不出退化的——
 * 一个猜了窗口的实现照样含有绝对数值。
 */
import { describe, expect, it } from 'vitest';

import { contextUsage, formatContextUsage, groupDigits } from '@/render/usage.js';
import type { RunSummary } from '@/render/types.js';

/** 缓存读远大于输入：两种口径的差别在这份数据上是一个数量级。 */
const USAGE: RunSummary = {
  inputTokens: 1_200,
  outputTokens: 300,
  cacheReadTokens: 98_000,
  cacheWriteTokens: 500,
  turns: 3,
  wallMs: 1_000,
  peakInputTokens: 40_000,
};

describe('口径按配置声明去算（tasks 3.6）', () => {
  it('两种口径在同一份用量上得出的合计不同——这正是那个差一个数量级的坑', () => {
    const included = contextUsage(USAGE, { scope: 'cache-included', window: undefined });
    const excluded = contextUsage(USAGE, { scope: 'cache-excluded', window: undefined });

    expect(included.used).toBe(1_200);
    expect(excluded.used).toBe(99_200);
  });

  it('口径未声明时不给合计——少一个数字，好过多一个错的', () => {
    const usage = contextUsage(USAGE, { scope: undefined, window: 200_000 });

    expect(usage.used).toBeUndefined();
    // 有窗口也算不出比例：分子都没有。
    expect(usage.percent).toBeUndefined();
  });

  it('口径未声明时两项原样列出，一个百分号都不出现', () => {
    const text = formatContextUsage(contextUsage(USAGE, { scope: undefined, window: 200_000 }));

    expect(text).toContain(groupDigits(USAGE.inputTokens));
    expect(text).toContain(groupDigits(USAGE.cacheReadTokens));
    expect(text).not.toContain('%');
  });
});

describe('窗口未配置就不显示百分比（tasks 3.5）', () => {
  it('只有口径没有窗口：报绝对数值，且不含百分号', () => {
    const text = formatContextUsage(
      contextUsage(USAGE, { scope: 'cache-excluded', window: undefined }),
    );

    expect(text).toContain(groupDigits(99_200));
    expect(text).not.toContain('%');
  });

  it('两者都有才给比例，且比例是"最近一次请求装了多少除以窗口"', () => {
    const usage = contextUsage(USAGE, { scope: 'cache-excluded', window: 200_000 });

    expect(usage.percent).toBeCloseTo(20, 5);
    expect(formatContextUsage(usage)).toContain('20.0%');
  });

  it('分母也写在界面上：只有分子的比例没法被人核对', () => {
    const text = formatContextUsage(
      contextUsage(USAGE, { scope: 'cache-included', window: 80_000 }),
    );

    expect(text).toContain(groupDigits(80_000));
    expect(text).toContain('50.0%');
  });
});

/**
 * **累计不是占用**：工具循环每一步重发整段历史，一场对话的累计输入量是"步数 × 历史
 * 长度"。第一版拿它去除窗口，十几步之后比例就过百，而窗口其实还空着一大半。
 */
describe('比例的分子是单次请求，不是累计', () => {
  /** 一次二十步的工具循环：累计两百万，还没带上单次最大值。 */
  const NO_PEAK: RunSummary = {
    inputTokens: 2_000_000,
    outputTokens: 5_000,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    turns: 20,
    wallMs: 1_000,
  };
  const LONG_LOOP: RunSummary = { ...NO_PEAK, peakInputTokens: 120_000 };

  it('累计两百万、单次十二万、窗口一百万：报 12%，不报 200%', () => {
    const usage = contextUsage(LONG_LOOP, { scope: 'cache-excluded', window: 1_000_000 });

    expect(usage.percent).toBeCloseTo(12, 5);
    const text = formatContextUsage(usage);
    expect(text).toContain('12.0%');
    // 累计照旧报，但标明是累计。
    expect(text).toContain(`累计 ${groupDigits(2_000_000)}`);
  });

  it('还不知道单次多大（一次都没跑过）：不给比例，也不拿累计顶上', () => {
    const usage = contextUsage(NO_PEAK, { scope: 'cache-excluded', window: 1_000_000 });

    expect(usage.percent).toBeUndefined();
    expect(formatContextUsage(usage)).not.toContain('%');
  });
});

describe('数字的可读形态', () => {
  it('千分位分组：终端里一串七位数字不分组，人读不出量级', () => {
    expect([groupDigits(0), groupDigits(999), groupDigits(1_234_567)]).toEqual([
      '0',
      '999',
      '1,234,567',
    ]);
  });
});

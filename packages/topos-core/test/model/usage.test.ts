import { describe, expect, it } from 'vitest';

import { isModelError } from '@/model/types';
import {
  CACHE_USAGE_FIELDS,
  createFillNoticeGate,
  fillNoticeMessage,
  normalizeTransportUsage,
} from '@/model/usage';

/**
 * 归一层的规矩，逐条钉死（design D9）。
 *
 * 这一层同时守着两件互相拉扯的事：**开箱即用**（多数兼容端点不回传缓存量，不该因此
 * 跑不起来）与**账目可查**（补出来的 0 与端点报的 0 必须分得开）。两者的接合点只有
 * 一个——`filled` 这份清单如实与否。它一旦开始撒谎，本文件其余用例全都失去意义。
 */
describe('用量归一：缺失即补零，补了哪几项如实回报', () => {
  it('端点只给了输入输出时，缓存两项补零并**逐项**列进 filled', () => {
    const normalized = normalizeTransportUsage({ raw: { inputTokens: 10, outputTokens: 2 } });

    expect(normalized.usage).toEqual({
      inputTokens: 10,
      outputTokens: 2,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    });
    expect(normalized.filled).toEqual([...CACHE_USAGE_FIELDS]);
  });

  it('端点亲口报的 0 不进 filled——「不支持缓存」与「这次没命中」由此可分', () => {
    const reported = normalizeTransportUsage({
      raw: { inputTokens: 10, outputTokens: 2, cacheReadTokens: 0, cacheWriteTokens: 0 },
    });
    const guessed = normalizeTransportUsage({ raw: { inputTokens: 10, outputTokens: 2 } });

    // 四项数值一模一样，唯一的区别就在这份清单上。
    expect(reported.usage).toEqual(guessed.usage);
    expect(reported.filled).toEqual([]);
    expect(guessed.filled).toEqual([...CACHE_USAGE_FIELDS]);
  });

  it('只缺一项时也只补一项，一个不多一个不少', () => {
    const normalized = normalizeTransportUsage({
      raw: { inputTokens: 10, outputTokens: 2, cacheReadTokens: 512 },
    });

    expect(normalized.filled).toEqual(['cacheWriteTokens']);
    expect(normalized.usage.cacheReadTokens).toBe(512);
  });

  it('线上的 null 与「字段压根不存在」同义，都算没给', () => {
    const normalized = normalizeTransportUsage({
      raw: { inputTokens: 10, outputTokens: 2, cacheReadTokens: null, cacheWriteTokens: null },
    });

    expect(normalized.filled).toEqual([...CACHE_USAGE_FIELDS]);
  });

  it('整份用量都没有时四项全补，且四项全列——不是空清单', () => {
    const normalized = normalizeTransportUsage({ raw: undefined });

    expect(normalized.usage).toEqual({
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    });
    expect(normalized.filled).toEqual([
      'inputTokens',
      'outputTokens',
      'cacheReadTokens',
      'cacheWriteTokens',
    ]);
  });
});

describe('宽容只针对「没给」，不针对「给错」', () => {
  const cases: readonly (readonly [string, Record<string, unknown>, string])[] = [
    [
      '负数',
      { inputTokens: -1, outputTokens: 2, cacheReadTokens: 0, cacheWriteTokens: 0 },
      'inputTokens',
    ],
    [
      '小数',
      { inputTokens: 10, outputTokens: 2.5, cacheReadTokens: 0, cacheWriteTokens: 0 },
      'outputTokens',
    ],
    [
      '字符串',
      { inputTokens: 10, outputTokens: 2, cacheReadTokens: '3', cacheWriteTokens: 0 },
      'cacheReadTokens',
    ],
    [
      'NaN',
      { inputTokens: 10, outputTokens: 2, cacheReadTokens: 0, cacheWriteTokens: Number.NaN },
      'cacheWriteTokens',
    ],
  ];

  for (const [label, raw, field] of cases) {
    it(`端点回了${label}时报错，而不是被补零抹平`, () => {
      // 「没给」是端点的能力问题，「给错」是端点在乱报数。后者被抹平，
      // 一个正在报废数的端点看起来会一切正常。
      const thrown = (() => {
        try {
          return normalizeTransportUsage({ raw });
        } catch (error: unknown) {
          return error;
        }
      })();

      expect(isModelError(thrown, 'MODEL_USAGE_MISSING')).toBe(true);
      expect((thrown as Error).message).toContain(field);
    });
  }
});

describe('补零提醒的闸门：同一件事只说一次', () => {
  it('第一次交出全部补零字段，之后同样的补零一个字都不再说', () => {
    const gate = createFillNoticeGate();

    expect(gate.take([...CACHE_USAGE_FIELDS])).toEqual([...CACHE_USAGE_FIELDS]);
    expect(gate.take([...CACHE_USAGE_FIELDS])).toEqual([]);
    expect(gate.take([...CACHE_USAGE_FIELDS])).toEqual([]);
  });

  it('后来才出现的**新**字段仍然说一次——那是一件还没说过的事', () => {
    const gate = createFillNoticeGate();

    expect(gate.take(['cacheWriteTokens'])).toEqual(['cacheWriteTokens']);
    // 只挑出新的那一项，已经说过的不重复。
    expect(gate.take(['cacheReadTokens', 'cacheWriteTokens'])).toEqual(['cacheReadTokens']);
    expect(gate.take(['cacheReadTokens', 'cacheWriteTokens'])).toEqual([]);
  });

  it('预先声明的字段从一开始就不提醒', () => {
    const gate = createFillNoticeGate(['cacheWriteTokens']);

    expect(gate.take(['cacheWriteTokens'])).toEqual([]);
    // 声明之外的补零照样要说：声明是「我知道这几项」，不是「以后都别烦我」。
    expect(gate.take([...CACHE_USAGE_FIELDS])).toEqual(['cacheReadTokens']);
  });

  it('没有补零就没有话说', () => {
    expect(createFillNoticeGate().take([])).toEqual([]);
  });
});

describe('提醒的正文', () => {
  it('说清补了哪几项、这意味着什么、以及怎么让它不再出现', () => {
    const message = fillNoticeMessage(['cacheWriteTokens']);

    // 缺了任何一半，读到的人都只会把它当噪音：不知道是哪一项 → 无从查；
    // 不知道后果 → 不会管；不知道怎么关掉 → 只能忍着或把提醒整个关掉。
    expect(message).toContain('cacheWriteTokens');
    expect(message).toContain('filled');
    expect(message).toContain('fillUsage');
  });

  it('补了几项就点名几项', () => {
    const message = fillNoticeMessage([...CACHE_USAGE_FIELDS]);

    expect(message).toContain('cacheReadTokens');
    expect(message).toContain('cacheWriteTokens');
  });
});

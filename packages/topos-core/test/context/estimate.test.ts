/**
 * tasks 3.1–3.3：事前用量估算。
 *
 * 本文件守的是**口径**，不是精度——没有任何本地算法能算准端点的计费 token。
 * 因此每条用例都只钉住三类性质：
 *
 *  1. **接口自称是估计**（函数名与返回字段都写着 estimate），调用方不可能把它
 *     误当作精确值：把估计值当精确值用，最后一步会以为还有余量、实际已经超了。
 *  2. **量级正确且方向保守**（宁可高估）：低估是唯一危险的方向。
 *  3. **不崩**：附件、非法入参、空历史都不得让估算抛出——它跑在每一步请求之前，
 *     炸在这里等于把整次运行赔进去。
 */
import { describe, expect, it } from 'vitest';

import {
  ASCII_CHARS_PER_TOKEN,
  BASE64_CHARS_PER_TOKEN,
  BASE64_EXPANSION,
  MESSAGE_OVERHEAD_TOKENS,
  TOKENS_PER_WIDE_CHAR,
  estimateContextTokens,
  type EstimatableMessage,
} from '@/context/estimate';
import type { ModelContentBlock, ModelRole } from '@/session/types';

function message(role: ModelRole, ...content: readonly ModelContentBlock[]): EstimatableMessage {
  return { role, content };
}

function textMessage(role: ModelRole, text: string): EstimatableMessage {
  return message(role, { kind: 'text', text });
}

describe('估算的自我声明', () => {
  it('函数与返回字段都自称估计，返回值里没有任何自称精确的东西', () => {
    const estimate = estimateContextTokens([textMessage('user', 'hello')]);

    // 名字是唯一会被调用方读到的东西。字段叫 `tokens` 的那一刻，
    // 下游就会拿它去做减法算余量，而那正是本节要防的误用。
    expect(Object.keys(estimate).sort()).toEqual(['estimatedTokens', 'messages', 'unsizedBlobs']);
    expect(estimate.estimatedTokens).toBeGreaterThan(0);
    expect(estimate.messages).toBe(1);
  });

  it('空历史估作零，且不抛', () => {
    expect(estimateContextTokens([])).toEqual({
      estimatedTokens: 0,
      messages: 0,
      unsizedBlobs: 0,
    });
  });
});

describe('文本的估算口径', () => {
  it('英文按每四个字符一个 token 折算，量级落在同一个数量级里', () => {
    const chars = 4000;
    const estimate = estimateContextTokens([textMessage('user', 'a'.repeat(chars))]);
    const expected = chars / ASCII_CHARS_PER_TOKEN;

    expect(estimate.estimatedTokens).toBeGreaterThanOrEqual(expected);
    // 只多出每条消息的固定开销，不许凭空膨胀出一倍。
    expect(estimate.estimatedTokens).toBeLessThanOrEqual(expected + MESSAGE_OVERHEAD_TOKENS + 1);
  });

  it('中文不按英文口径折算——同样的字符数估得明显更高', () => {
    const chars = 1000;
    const ascii = estimateContextTokens([textMessage('user', 'a'.repeat(chars))]);
    const wide = estimateContextTokens([textMessage('user', '字'.repeat(chars))]);

    // 一个汉字通常一到两个 token，一个英文字符约四分之一个。
    // 把中文按英文口径算，一份中文长会话会被低估到只有真实值的零头。
    expect(wide.estimatedTokens).toBeGreaterThan(ascii.estimatedTokens * 3);
    expect(wide.estimatedTokens).toBeGreaterThanOrEqual(chars * TOKENS_PER_WIDE_CHAR);
  });

  it('文本越长估得越多，且每条消息本身有固定开销', () => {
    const short = estimateContextTokens([textMessage('user', 'ab')]);
    const long = estimateContextTokens([textMessage('user', 'ab'.repeat(500))]);
    const many = estimateContextTokens(Array.from({ length: 10 }, () => textMessage('user', 'ab')));

    expect(long.estimatedTokens).toBeGreaterThan(short.estimatedTokens);
    // 十条空消息不等于一条：角色标记与分隔符在每条上都要付一次。
    expect(many.estimatedTokens).toBeGreaterThanOrEqual(10 * MESSAGE_OVERHEAD_TOKENS);
    expect(many.messages).toBe(10);
  });
});

describe('工具调用与结果', () => {
  it('工具入参按序列化后的文本计入，不是被当成零', () => {
    const bare = estimateContextTokens([
      message('assistant', { kind: 'tool_use', callId: 'c1', name: 'Bash' }),
    ]);
    const withInput = estimateContextTokens([
      message('assistant', {
        kind: 'tool_use',
        callId: 'c1',
        name: 'Bash',
        input: { command: 'x'.repeat(4000) },
      }),
    ]);

    expect(withInput.estimatedTokens).toBeGreaterThan(bare.estimatedTokens + 900);
  });

  it('序列化不了的入参不会让估算炸掉——它跑在每一步请求之前', () => {
    const circular: Record<string, unknown> = {};
    circular.self = circular;

    const estimate = estimateContextTokens([
      message('assistant', { kind: 'tool_use', callId: 'c1', name: 'Bash', input: circular }),
    ]);

    expect(estimate.estimatedTokens).toBeGreaterThan(0);
    expect(Number.isFinite(estimate.estimatedTokens)).toBe(true);
  });

  it('工具结果的正文计入估算', () => {
    const estimate = estimateContextTokens([
      message('tool', { kind: 'tool_result', callId: 'c1', output: 'y'.repeat(4000) }),
    ]);

    expect(estimate.estimatedTokens).toBeGreaterThanOrEqual(4000 / ASCII_CHARS_PER_TOKEN);
  });
});

describe('附件（blob 块）', () => {
  it('含附件的历史不崩，且没有声明大小时如实记一笔"没数清"', () => {
    const estimate = estimateContextTokens([
      message('user', { kind: 'blob', locator: 'blob:abc', mediaType: 'image/png' }),
    ]);

    // 不崩是底线；同时**不许凭空编一个大小**——编出来的数字比没数更糟。
    expect(Number.isFinite(estimate.estimatedTokens)).toBe(true);
    expect(estimate.unsizedBlobs).toBe(1);
  });

  it('给出声明大小时按字节折算，且折算随字节数增长', () => {
    const block: ModelContentBlock = { kind: 'blob', locator: 'blob:abc' };
    const sizes = new Map<string, number>([['blob:abc', 9000]]);
    const declaredBlobBytes = (b: { readonly locator: string }): number | undefined =>
      sizes.get(b.locator);

    const counted = estimateContextTokens([message('user', block)], { declaredBlobBytes });
    const unsized = estimateContextTokens([message('user', block)]);

    expect(counted.unsizedBlobs).toBe(0);
    // base64 膨胀 4/3，再按 base64 文本的字符/token 折算——两个系数都写在实现里，
    // 用例照着算一遍，防的是"哪天有人把它改成一个说不出来路的魔数"。
    const expected = (9000 * BASE64_EXPANSION) / BASE64_CHARS_PER_TOKEN;
    expect(counted.estimatedTokens - unsized.estimatedTokens).toBeGreaterThanOrEqual(expected - 1);
    expect(counted.estimatedTokens - unsized.estimatedTokens).toBeLessThanOrEqual(expected + 1);
  });

  it('更大的附件估得更多', () => {
    const block: ModelContentBlock = { kind: 'blob', locator: 'blob:x' };
    const small = estimateContextTokens([message('user', block)], {
      declaredBlobBytes: () => 1000,
    });
    const large = estimateContextTokens([message('user', block)], {
      declaredBlobBytes: () => 100_000,
    });

    expect(large.estimatedTokens).toBeGreaterThan(small.estimatedTokens * 10);
  });

  it('声明大小非法（负数、NaN）时按没数清处理，不产生负的估计', () => {
    const block: ModelContentBlock = { kind: 'blob', locator: 'blob:x' };

    const negative = estimateContextTokens([message('user', block)], {
      declaredBlobBytes: () => -1,
    });
    const nan = estimateContextTokens([message('user', block)], {
      declaredBlobBytes: () => Number.NaN,
    });

    expect(negative.unsizedBlobs).toBe(1);
    expect(nan.unsizedBlobs).toBe(1);
    expect(negative.estimatedTokens).toBeGreaterThanOrEqual(0);
  });
});

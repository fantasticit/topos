import { expect, it } from 'vitest';
import { claudeUsage, codexUsage, subtractUsage } from '@/providers/usage.js';
it('两家缓存计数归一且续轮从历史累计值中扣除基线', () => {
  expect(
    claudeUsage({
      input_tokens: 10,
      output_tokens: 3,
      cache_read_input_tokens: 20,
      cache_creation_input_tokens: 5,
    }),
  ).toEqual({ inputTokens: 35, outputTokens: 3, cachedInputTokens: 20, cacheWriteInputTokens: 5 });
  const total = codexUsage({ inputTokens: 100, outputTokens: 20, cachedInputTokens: 50 })!;
  const last = codexUsage({ inputTokens: 30, outputTokens: 4, cachedInputTokens: 10 })!;
  expect(subtractUsage(total, subtractUsage(total, last))).toEqual(last);
  expect(claudeUsage({})).toBeUndefined();
});

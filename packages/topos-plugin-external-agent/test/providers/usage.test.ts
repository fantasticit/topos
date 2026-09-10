import { ClaudeUsageLedger, preferredUsage } from '@/providers/claude-usage.js';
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

it('逐消息用量去重，零汇总不覆盖非零观测，缓存只计入输入一次', () => {
  const ledger = new ClaudeUsageLedger();
  ledger.observe({
    type: 'message_start',
    message: {
      id: 'one',
      usage: { input_tokens: 10, output_tokens: 0, cache_read_input_tokens: 20 },
    },
  });
  ledger.observe({ type: 'message_delta', usage: { output_tokens: 7 } });
  ledger.observe({
    type: 'assistant',
    message: {
      id: 'one',
      usage: { input_tokens: 10, output_tokens: 7, cache_read_input_tokens: 20 },
    },
  });
  ledger.observe({
    type: 'message_start',
    message: {
      id: 'two',
      usage: { input_tokens: 5, output_tokens: 0, cache_read_input_tokens: 30 },
    },
  });
  ledger.observe({ type: 'message_delta', usage: { output_tokens: 3 } });
  expect(
    preferredUsage(claudeUsage({ input_tokens: 0, output_tokens: 0 }), ledger.total()),
  ).toEqual({ inputTokens: 65, outputTokens: 10, cachedInputTokens: 50, cacheWriteInputTokens: 0 });
  expect(new ClaudeUsageLedger().total()).toBeUndefined();
});

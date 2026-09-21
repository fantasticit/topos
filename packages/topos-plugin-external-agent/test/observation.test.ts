import { expect, it } from 'vitest';
import { observeProviderEvent } from '@/observation.js';
import { PROVIDER_CAPABILITIES } from '@/provider-capabilities.js';

it('Antigravity 单独声明协议能力，不把整轮用量或未知字段当作窗口观测', () => {
  expect(PROVIDER_CAPABILITIES).toHaveProperty('antigravity');
  const observed = observeProviderEvent(undefined, {
    provider: 'antigravity',
    instructionId: 'a',
    generation: 1,
    at: 10,
    event: {
      kind: 'observation',
      data: {
        event: 'result',
        result: { usage: { input_tokens: 9000 } },
        type: 'init',
        model: 'untrusted-shape',
      },
    },
  });
  expect(observed.latestInput).toBeUndefined();
  expect(observed.contextUsed).toBeUndefined();
  expect(observed.capacity).toBeUndefined();
  expect(observed.reportedModel).toBeUndefined();
});

it('Codex 累计用量不能冒充上下文，最近输入与窗口容量分别保存', () => {
  const observed = observeProviderEvent(undefined, {
    provider: 'codex',
    instructionId: 'turn-1',
    generation: 2,
    at: 100,
    event: {
      kind: 'observation',
      data: {
        method: 'thread/tokenUsage/updated',
        params: {
          tokenUsage: {
            total: { inputTokens: 90000, outputTokens: 4000 },
            last: { inputTokens: 12000, outputTokens: 500 },
            modelContextWindow: 64000,
          },
        },
      },
    },
  });
  expect(observed.latestInput?.value).toBe(12000);
  expect(observed.capacity?.value).toBe(64000);
  expect(observed.contextUsed).toBeUndefined();
  expect(observed.latestInput).toMatchObject({ instructionId: 'turn-1', generation: 2, at: 100 });
});

it('运行时报告不同模型后不沿用旧窗口读数', () => {
  const first = observeProviderEvent(undefined, {
    provider: 'codex',
    instructionId: 'a',
    generation: 0,
    at: 1,
    event: {
      kind: 'observation',
      data: {
        method: 'thread/tokenUsage/updated',
        params: { tokenUsage: { last: { inputTokens: 100 }, modelContextWindow: 1000 } },
      },
    },
  });
  const changed = observeProviderEvent(first, {
    provider: 'claude',
    instructionId: 'a',
    generation: 0,
    at: 2,
    event: { kind: 'observation', data: { type: 'system', subtype: 'init', model: 'other-model' } },
  });
  expect(changed.capacity).toBeUndefined();
  expect(changed.latestInput).toBeUndefined();
  expect(changed.reportedModel).toBe('other-model');
});

it('Claude 单次输入包含缓存但不累加重复包，Gemini 整轮用量不充当窗口占用', () => {
  const input = {
    provider: 'claude' as const,
    instructionId: 'a',
    generation: 0,
    at: 10,
    event: {
      kind: 'observation' as const,
      data: {
        type: 'message_start',
        message: {
          usage: {
            input_tokens: 100,
            cache_read_input_tokens: 900,
            cache_creation_input_tokens: 20,
          },
        },
      },
    },
  };
  const first = observeProviderEvent(undefined, input);
  const repeated = observeProviderEvent(first, input);
  expect(repeated.latestInput?.value).toBe(1020);
  const next = observeProviderEvent(repeated, {
    provider: 'gemini',
    instructionId: 'b',
    generation: 1,
    at: 11,
    event: { kind: 'observation', data: { type: 'result', stats: { input_tokens: 5000 } } },
  });
  expect(next.latestInput).toBeUndefined();
  expect(next.contextUsed).toBeUndefined();
  expect(next.capacity).toBeUndefined();
});
it.each(['thinking_delta', 'text_delta'])('Claude %s 已有运行证据时不再显示启动中', (type) => {
  const previous = {
    version: 1,
    instructionId: 'one',
    generation: 0,
    phase: 'starting' as const,
    health: 'unknown' as const,
    lastActivityAt: 1,
  };
  const observed = observeProviderEvent(previous, {
    provider: 'claude',
    instructionId: 'one',
    generation: 0,
    at: 2,
    event: {
      kind: 'observation',
      data: { type: 'stream_event', event: { type: 'content_block_delta', delta: { type } } },
    },
  });
  expect(observed.phase).toBe('running');
});

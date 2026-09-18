import { expect, it } from 'vitest';
import { antigravityUsage, AntigravityEvents } from '@/providers/antigravity-events.js';
import { EventDelivery } from '@/providers/shared.js';
import type { ProviderEvent, ProviderTurn } from '@/ports.js';

it.each([NaN, Infinity, -1, '100'])('拒收无效用量 %s', (input_tokens) => {
  expect(antigravityUsage({ input_tokens, output_tokens: 3 })).toBeUndefined();
});

it('新会话无步骤用量时可以使用本会话结果，重复结束步骤不重复发正文', async () => {
  const received: ProviderEvent[] = [];
  const turn: ProviderTurn = {
    profile: { id: 'ag', name: 'AG', provider: 'antigravity', command: 'agy', enabled: true },
    cwd: process.cwd(),
    prompt: 'TASK',
    signal: new AbortController().signal,
    emit: async (event) => {
      received.push(event);
    },
  };
  const delivery = new EventDelivery(turn);
  const events = new AntigravityEvents(turn, delivery);
  events.receive({ event: 'init', conversation_id: 'new' });
  const step = {
    event: 'step_update',
    step_update: {
      conversation_id: 'new',
      step_index: 1,
      step_type: 'agent_response',
      text_delta: 'REPLY',
      state: 'DONE',
    },
  };
  events.receive(step);
  events.receive(step);
  events.receive({
    event: 'result',
    result: {
      conversation_id: 'new',
      status: 'SUCCESS',
      response: 'REPLY',
      usage: { input_tokens: 10, output_tokens: 3, cache_read_tokens: 4 },
    },
  });
  await delivery.flush();
  expect(
    received
      .filter((event) => event.kind === 'text')
      .map((event) => event.text)
      .join(''),
  ).toBe('REPLY');
  expect(events.usage).toEqual({
    inputTokens: 10,
    outputTokens: 3,
    cachedInputTokens: 4,
    cacheWriteInputTokens: 0,
  });
});

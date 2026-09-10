import { expect, it } from 'vitest';
import { CodexEvents } from '@/providers/codex-events.js';
import { EventDelivery } from '@/providers/shared.js';
import type { ProviderTurn } from '@/ports.js';

it('Codex 嵌套服务端错误保留原始观察，终态原因只读取具体 message', async () => {
  const message = "The 'selected-model' model requires a newer version of Codex.";
  const observed: unknown[] = [];
  const turn = {
    emit: async (event: unknown) => {
      observed.push(event);
    },
  } as ProviderTurn;
  const delivery = new EventDelivery(turn);
  const events = new CodexEvents(delivery);
  events.start();
  const params = {
    error: { message: JSON.stringify({ type: 'error', status: 400, error: { message } }) },
    willRetry: false,
  };
  events.receive('error', params);
  expect(await events.completed).toBe('failed');
  expect(events.error).toBe(message);
  await delivery.flush();
  expect(observed).toContainEqual({ kind: 'observation', data: { method: 'error', params } });
});

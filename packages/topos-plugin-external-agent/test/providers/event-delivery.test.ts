import { expect, it } from 'vitest';
import { EventDelivery } from '@/providers/shared.js';
import type { ProviderEvent, ProviderTurn } from '@/ports.js';

it('慢消费者下合并连续参数分片，完整保留正文与事件边界', async () => {
  const received: ProviderEvent[] = [];
  const delivery = new EventDelivery({
    emit: async (event) => {
      received.push(event);
    },
  } as ProviderTurn);
  for (let index = 0; index < 10000; index += 1) {
    delivery.emit({
      kind: 'observation',
      data: {
        type: 'content_block_delta',
        index: 0,
        delta: { type: 'input_json_delta', partial_json: 'x' },
      },
    });
  }
  delivery.emit({ kind: 'observation', data: { type: 'content_block_stop', index: 0 } });
  delivery.emit({ kind: 'terminal', status: 'completed' });
  await delivery.flush();
  expect(received.length).toBeLessThan(10);
  const parts = received
    .filter((event) => event.kind === 'observation')
    .map((event) => (event.data as { delta?: { partial_json: string } }).delta?.partial_json ?? '');
  expect(parts.join('')).toBe('x'.repeat(10000));
  expect(received.at(-1)).toEqual({ kind: 'terminal', status: 'completed' });
});

it('持久化失败仍处理后续终态，并向调用者报告失败', async () => {
  const received: ProviderEvent[] = [];
  const delivery = new EventDelivery({
    emit: async (event) => {
      received.push(event);
      if (event.kind === 'text') {
        throw new Error('disk');
      }
    },
  } as ProviderTurn);
  delivery.emit({ kind: 'text', text: 'valid' });
  delivery.emit({ kind: 'terminal', status: 'failed' });
  await expect(delivery.flush()).rejects.toThrow('disk');
  expect(received.at(-1)?.kind).toBe('terminal');
});

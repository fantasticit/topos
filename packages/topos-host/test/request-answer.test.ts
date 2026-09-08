import { describe, expect, it } from 'vitest';

import { withHost } from './support.js';

describe('answerRequest', () => {
  it('id 对不上时返回 false 且 promise 仍 pending', async () => {
    await withHost(async (host) => {
      const pending = host.requests.parkInput('s', 'q1', { type: 'input', prompt: '?' });
      expect(
        host.answerRequest('s', 'missing', { type: 'input', outcome: 'answered', value: 'x' }),
      ).toBe(false);
      const raced = await Promise.race([
        pending.then(() => 'resolved' as const),
        Promise.resolve().then(() => 'pending' as const),
      ]);
      expect(raced).toBe('pending');
    });
  });
});

it('外部回答成功立即广播剩余请求，过期回答不再广播', async () => {
  await withHost(async (host) => {
    const received: unknown[] = [];
    host.onEnvelope((envelope) => received.push(envelope));
    const first = host.requests.parkInput('s', 'q1', { type: 'input', prompt: '?' });
    const second = host.requests.parkInput('s', 'q2', { type: 'input', prompt: '?' });
    expect(
      host.answerRequest('s', 'q1', { type: 'input', outcome: 'answered', value: '材料' }),
    ).toBe(true);
    expect(received).toEqual([
      expect.objectContaining({
        type: 'status',
        sessionId: 's',
        pending: [expect.objectContaining({ id: 'q2' })],
      }),
    ]);
    expect(
      host.answerRequest('s', 'q2', { type: 'input', outcome: 'answered', value: '文档' }),
    ).toBe(true);
    expect(received.at(-1)).toMatchObject({ type: 'status', sessionId: 's', pending: [] });
    expect(host.answerRequest('s', 'q2', { type: 'input', outcome: 'answered' })).toBe(false);
    expect(received).toHaveLength(2);
    await Promise.all([first, second]);
  });
});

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

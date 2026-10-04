import { describe, expect, it } from 'vitest';

import type { AgentEnvelope } from '@/types.js';

import { withHost } from './support.js';

describe('插件资产目录失效兼容', () => {
  it('旧插件无参通知在新 Host 上落到稳定通用主题，显式旧主题保持不变', async () => {
    await withHost(async (host) => {
      const received: AgentEnvelope[] = [];
      const stop = host.onEnvelope((envelope) => received.push(envelope));

      host.emitCatalog();
      host.emitCatalog('user-skills');

      stop();
      expect(received).toEqual([
        { type: 'catalog', change: 'assets' },
        { type: 'catalog', change: 'user-skills' },
      ]);
    });
  });
});

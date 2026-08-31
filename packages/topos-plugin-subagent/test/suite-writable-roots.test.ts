import { describe, expect, it, vi } from 'vitest';
import type { AgentConfig, RunContext } from '@topos/core';
import { createSubagentSuite } from '@/suite';
import { createChildSessionStarter } from '@/child';

vi.mock('@/child', () => ({ createChildSessionStarter: vi.fn(() => vi.fn()) }));

describe('子代理继承宿主明确授予的写入根', () => {
  it('suite真正转发目录给子运行创建器，不只是配置口袋里留一个无消费者的字段', () => {
    const roots = ['/tmp/topos-child-output'];
    createSubagentSuite(
      { session: {} } as RunContext,
      {} as AgentConfig,
      {
        experts: { list: async () => [], load: async () => null },
        lifecycleId: 'life',
        newId: () => 'id',
        extraWritableRoots: roots,
        workStore: {
          load: async () => [],
          apply: async () => ({ ok: true, items: [], changed: [] }),
        },
      },
      [],
    );
    expect(vi.mocked(createChildSessionStarter).mock.calls[0]?.[2]?.extraWritableRoots).toBe(roots);
  });
});

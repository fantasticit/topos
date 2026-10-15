import { sessionProjectionContribution } from '@topos/plugin-node-api';
import { describe, expect, it } from 'vitest';

import { createPluginContributionRegistry, materializePluginSessionPresentation } from '@/index.js';

const CONTEXT = {
  runtime: {} as never,
  userId: 'local',
  extensionSlots: { consumers: () => [] },
  session: { sessionId: 's1', workspaceId: 'w1' },
};

describe('会话展示投影', () => {
  it('只物化已启用所有者的闭合展示字段', async () => {
    const registry = createPluginContributionRegistry();
    registry.register(
      { id: '@fixture/enabled', version: '1.0.0', generation: 1 },
      'session-projection',
      'main',
      sessionProjectionContribution({ project: () => ({ pinned: true }) }),
    );
    registry.register(
      { id: '@fixture/disabled', version: '1.0.0', generation: 1 },
      'session-projection',
      'main',
      sessionProjectionContribution({ project: () => ({ title: '不可见' }) }),
    );

    await expect(
      materializePluginSessionPresentation(registry, CONTEXT, new Set(['@fixture/enabled'])),
    ).resolves.toEqual({ pinned: true });
  });

  it('两个插件写同一个字段时拒绝，不按激活顺序覆盖', async () => {
    const registry = createPluginContributionRegistry();
    for (const id of ['@fixture/one', '@fixture/two']) {
      registry.register(
        { id, version: '1.0.0', generation: 1 },
        'session-projection',
        'main',
        sessionProjectionContribution({ project: () => ({ title: id }) }),
      );
    }

    await expect(materializePluginSessionPresentation(registry, CONTEXT)).rejects.toThrow(
      'DUPLICATE_SESSION_PROJECTION',
    );
  });
});

describe('会话展示的字面量字段', () => {
  function registryWith(projection: Readonly<Record<string, unknown>>) {
    const registry = createPluginContributionRegistry();
    registry.register(
      { id: '@fixture/owner', version: '1.0.0', generation: 1 },
      'session-projection',
      'main',
      sessionProjectionContribution({ project: () => projection as never }),
    );
    return registry;
  }

  it('hidden 只收 true、reusable 只收 false，原样物化', async () => {
    await expect(
      materializePluginSessionPresentation(
        registryWith({ hidden: true, reusable: false }),
        CONTEXT,
      ),
    ).resolves.toEqual({ hidden: true, reusable: false });
  });

  it.each([{ hidden: false }, { hidden: 'yes' }, { reusable: true }, { reusable: 0 }])(
    '取别的值整份投影拒收：%o',
    async (projection) => {
      await expect(
        materializePluginSessionPresentation(
          registryWith({ title: '别的字段也不留', ...projection }),
          CONTEXT,
        ),
      ).rejects.toThrow('INVALID_SESSION_PROJECTION');
    },
  );
});

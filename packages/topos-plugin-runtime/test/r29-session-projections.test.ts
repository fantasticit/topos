import { expect, it } from 'vitest';
import { sessionProjectionContribution } from '@topos/plugin-node-api';
import { createPluginContributionRegistry, materializePluginSessionPresentation } from '@/index.js';
it('通道来源和实际执行者各自拥有展示字段，不绕过重复所有权守卫', async () => {
  const registry = createPluginContributionRegistry();
  for (const [id, fields] of [
    ['@fixture/source', { icon: 'data:image/png;base64,AA==', pinned: true }],
    ['@fixture/executor', { executorIcon: 'data:image/png;base64,AQ==' }],
  ] as const) {
    registry.register(
      { id, version: '1', generation: 1 },
      'session-projection',
      'test',
      sessionProjectionContribution({ project: () => fields }),
    );
  }
  await expect(
    materializePluginSessionPresentation(registry, {
      runtime: {} as never,
      userId: 'u1',
      extensionSlots: { consumers: () => [] },
      session: { workspaceId: 'w1', sessionId: 's1' },
    }),
  ).resolves.toEqual({
    icon: 'data:image/png;base64,AA==',
    pinned: true,
    executorIcon: 'data:image/png;base64,AQ==',
  });
});

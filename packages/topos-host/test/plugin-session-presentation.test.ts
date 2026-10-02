import { sessionProjectionContribution } from '@topos/plugin-node-api';
import { createPluginContributionRegistry } from '@topos/plugin-runtime';
import { expect, it } from 'vitest';

import { openWorkspace, withHost } from '@/../test/support.js';

it('会话列表与首次信封统一物化插件展示字段', async () => {
  const registry = createPluginContributionRegistry();
  registry.register(
    { id: '@fixture/presentation', version: '1.0.0', generation: 1 },
    'session-projection',
    'main',
    sessionProjectionContribution({
      project: ({ session }) =>
        session.sessionId === 'presented'
          ? { title: '固定标题', pinned: true, notifyNeedsInput: false }
          : undefined,
    }),
  );
  await withHost(
    async (host) => {
      await openWorkspace(host);
      const events: unknown[] = [];
      host.onEnvelope((event) => events.push(event));
      await host.createSession('presented', 'w1');

      await expect(host.listSessions('w1')).resolves.toContainEqual(
        expect.objectContaining({
          sessionId: 'presented',
          presentation: { title: '固定标题', pinned: true, notifyNeedsInput: false },
        }),
      );
      expect(events).toContainEqual(
        expect.objectContaining({
          type: 'session',
          session: expect.objectContaining({
            presentation: { title: '固定标题', pinned: true, notifyNeedsInput: false },
          }),
        }),
      );
    },
    { pluginContributions: registry },
  );
});

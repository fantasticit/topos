import { sessionProjectionContribution } from '@topos/plugin-node-api';
import { createPluginContributionRegistry } from '@topos/plugin-runtime';
import { expect, it } from 'vitest';

import { openSessionLog } from '@topos/core';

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

it('插件投影 hidden 的会话不进列表：内存那一半与盘上恢复的那一半都过滤，不点名工作区时也一样', async () => {
  const registry = createPluginContributionRegistry();
  const hidden = new Set(['live-hidden', 'disk-hidden']);
  registry.register(
    { id: '@fixture/presentation', version: '1.0.0', generation: 1 },
    'session-projection',
    'main',
    sessionProjectionContribution({
      project: ({ session }) =>
        hidden.has(session.sessionId) ? { hidden: true, reusable: false } : undefined,
    }),
  );
  await withHost(
    async (host) => {
      await openWorkspace(host);
      await host.createSession('live-shown', 'w1');
      await host.createSession('live-hidden', 'w1');
      const workspace = await host.workspaceOf('w1');
      for (const sessionId of ['disk-shown', 'disk-hidden']) {
        await openSessionLog({ store: workspace.events, sessionId }).append([
          { type: 'user.message', text: sessionId, at: 1 },
        ]);
      }

      const listed = (await host.listSessions('w1')).map((session) => session.sessionId);
      expect(listed).toEqual(expect.arrayContaining(['live-shown', 'disk-shown']));
      expect(listed).not.toContain('live-hidden');
      expect(listed).not.toContain('disk-hidden');

      host.selectedWorkspaceId = null;
      const unscoped = (await host.listSessions()).map((session) => session.sessionId);
      expect(unscoped).toContain('live-shown');
      expect(unscoped).not.toContain('live-hidden');
    },
    { pluginContributions: registry },
  );
});

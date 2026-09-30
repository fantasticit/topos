import { expect, it } from 'vitest';
import { createConnectorStore, type ConnectorProvider } from '@topos/plugin-assistant-channels';
import { createPluginContributionRegistry } from '@topos/plugin-runtime';
import { userTurnFrame } from '@/session-frames.js';
import { assistantStore } from '@/assistants/store.js';
import { openWorkspace, withHost } from '@/../test/support.js';

it('通道任务的列表和首次通知固定使用通道名称，历史消息不能替换', async () => {
  const registry = createPluginContributionRegistry();
  const icon = 'data:image/png;base64,AA==';
  const provider: ConnectorProvider = {
    version: '1.0.0',
    definition: {
      id: 'fixture',
      name: 'Fixture',
      description: '测试消息通道',
      icon,
      auth: 'credentials',
      capabilities: {
        receiveTasks: true,
        reply: true,
        sendProactive: 'supported',
        groups: false,
      },
    },
    createAdapter: () => {
      throw new Error('此用例不创建适配器。');
    },
  };
  registry.register(
    { id: '@fixture/channels', version: '1.0.0', generation: 1 },
    'provided-slot',
    '@topos/plugin-assistant-channels.connectors',
    { cardinality: 'many', scope: 'process' },
  );
  registry.register(
    { id: '@fixture/provider', version: '1.0.0', generation: 1 },
    'consumed-slot',
    '@topos/plugin-assistant-channels.connectors',
    provider,
  );
  await withHost(
    async (host) => {
      await openWorkspace(host);
      const channels = createConnectorStore(host.process.docs, host.userId);
      const connection = {
        id: 'wechat',
        name: '微信助理',
        provider: 'fixture',
        revision: 1,
        workspaceId: 'w1',
        sandboxMode: 'read-only' as const,
        receive: true,
        send: true,
        health: 'ready' as const,
        allowedSenders: ['owner'],
        allowedGroups: [],
      };
      await channels.update((state) => {
        state.connections.push(connection);
      });
      const profile = (
        await assistantStore(host.process.docs, host.userId).migrate([connection])
      )[0]!;
      const events: unknown[] = [];
      host.onEnvelope((event) => events.push(event));
      await host.createSession(profile.sessionId, 'w1');
      host.emitFrame(profile.sessionId, userTurnFrame('你好', Date.now()));
      const listed = await host.listSessions('w1');
      expect(listed.find((one) => one.sessionId === profile.sessionId)).toMatchObject({
        title: connection.name,
        assistantName: connection.name,
        assistantIcon: icon,
      });
      expect(events).toContainEqual(
        expect.objectContaining({
          type: 'session',
          session: expect.objectContaining({
            assistantName: connection.name,
            assistantIcon: icon,
          }),
        }),
      );
    },
    { pluginContributions: registry },
  );
});

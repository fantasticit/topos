import { weixinProvider } from '@topos/assistant-channel-weixin';
import { expect, it } from 'vitest';
import { createConnectorStore } from '@topos/plugin-assistant-channels';
import { userTurnFrame } from '@/session-frames.js';
import { assistantStore } from '@/assistants/store.js';
import { openWorkspace, withHost } from '@/../test/support.js';

it('通道任务的列表和首次通知固定使用通道名称，历史消息不能替换', async () => {
  await withHost(async (host) => {
    await openWorkspace(host);
    const channels = createConnectorStore(host.process.docs, host.userId);
    const connection = {
      id: 'wechat',
      name: '微信助理',
      provider: 'weixin',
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
      assistantIcon: weixinProvider.definition.icon,
    });
    expect(events).toContainEqual(
      expect.objectContaining({
        type: 'session',
        session: expect.objectContaining({
          assistantName: connection.name,
          assistantIcon: weixinProvider.definition.icon,
        }),
      }),
    );
  });
});

import { assistantStore } from '@topos/plugin-assistant-channels';
import { expect, it, vi } from 'vitest';

import { handleConnector } from '@/connectors/rpc.js';
import { connectorManagerFor, startConnectorServices } from '@/connectors/wiring.js';
import { openWorkspace, provisionModel, withHost } from '@/../test/support.js';

it('机器人配置继承助理权限，不能通过通道请求扩大权限', async () => {
  await withHost(async (host) => {
    await provisionModel(host);
    await openWorkspace(host);
    await assistantStore(host.process.docs, host.userId).save({
      id: 'assistant',
      name: '助理',
      workspaceId: 'w1',
      enabled: true,
      sandboxMode: 'read-only',
    });
    const stop = await startConnectorServices(host);
    const configure = vi
      .spyOn(connectorManagerFor(host), 'configure')
      .mockResolvedValue({} as never);
    try {
      await handleConnector(host, 'connector.configure', {
        id: 'auth',
        draft: {
          assistantId: 'assistant',
          name: '飞书',
          workspaceId: 'untrusted',
          sandboxMode: 'workspace-write',
          receive: true,
          send: true,
          allowedSenders: ['member'],
          allowedGroups: [],
        },
      });
      expect(configure.mock.calls[0]?.[1]).toMatchObject({
        assistantId: 'assistant',
        workspaceId: 'w1',
        sandboxMode: 'read-only',
      });
    } finally {
      await stop();
    }
  });
});

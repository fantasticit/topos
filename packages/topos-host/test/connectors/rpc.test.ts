import { expect, it, vi } from 'vitest';

import { handleConnector } from '@/connectors/rpc.js';
import { connectorManagerFor, startConnectorServices } from '@/connectors/wiring.js';

import { openWorkspace, provisionModel, withHost } from '../support.js';

it('客户端未指定连接器权限时按工作区可写保存', async () => {
  await withHost(async (host) => {
    await provisionModel(host);
    await openWorkspace(host);
    const stop = await startConnectorServices(host);
    const manager = connectorManagerFor(host);
    const configure = vi.spyOn(manager, 'configure').mockImplementation(async (id, draft) => ({
      ...draft,
      id,
      provider: 'weixin',
      revision: 1,
      health: 'ready',
    }));
    try {
      await handleConnector(host, 'connector.configure', {
        id: 'auth-1',
        draft: {
          name: '微信',
          workspaceId: 'w1',
          receive: true,
          send: true,
          allowedSenders: [],
          allowedGroups: [],
        },
      });
      expect(configure.mock.calls[0]?.[1]).toMatchObject({ sandboxMode: 'workspace-write' });
    } finally {
      await stop();
    }
  });
});

it('客户端明确选择只读时保持只读', async () => {
  await withHost(async (host) => {
    await provisionModel(host);
    await openWorkspace(host);
    const stop = await startConnectorServices(host);
    const manager = connectorManagerFor(host);
    const configure = vi.spyOn(manager, 'configure').mockImplementation(async (id, draft) => ({
      ...draft,
      id,
      provider: 'weixin',
      revision: 1,
      health: 'ready',
    }));
    try {
      await handleConnector(host, 'connector.configure', {
        id: 'auth-1',
        draft: {
          name: '微信',
          workspaceId: 'w1',
          sandboxMode: 'read-only',
          receive: true,
          send: true,
          allowedSenders: [],
          allowedGroups: [],
        },
      });
      expect(configure.mock.calls[0]?.[1]).toMatchObject({ sandboxMode: 'read-only' });
    } finally {
      await stop();
    }
  });
});

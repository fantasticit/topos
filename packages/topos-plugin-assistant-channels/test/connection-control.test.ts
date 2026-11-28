import type { PluginPeerAccess } from '@topos/plugin-node-api';
import { expect, it, vi } from 'vitest';
import { createChannelConnectionControl } from '@/connection-control.js';
import type { Connection, ConnectorDefinition } from '@/types.js';
const definition: ConnectorDefinition = {
  id: 'fixture',
  name: '示例渠道',
  description: '连接测试',
  auth: 'credentials',
  capabilities: { receiveTasks: true, reply: true, sendProactive: 'supported', groups: false },
};
it('认证后由所属插件保存凭据，默认不启用消息收发，断开只移除对应渠道', async () => {
  let rows: Connection[] = [];
  const call = vi.fn(async (_owner: string, method: string, params: Record<string, unknown>) => {
    if (method === 'connector.list') {
      return { connections: rows };
    }
    if (method === 'connector.auth.begin') {
      return { id: 'attempt', status: 'confirmed' };
    }
    if (method === 'connector.configure') {
      rows = [
        {
          ...(params.draft as Connection),
          id: 'saved',
          provider: 'fixture',
          revision: 1,
          health: 'ready',
          account: 'account',
        },
      ];
      return {};
    }
    if (method === 'connector.remove') {
      rows = [];
      return {};
    }
    return {};
  });
  const connection = createChannelConnectionControl(definition);
  const context = {
    home: '/tmp',
    workspaceId: 'w',
    peers: { call } as unknown as PluginPeerAccess,
  };
  expect(await connection.connect(context, { token: 'private' })).toMatchObject({
    state: 'connected',
    account: { name: 'account' },
  });
  expect(call).toHaveBeenCalledWith(
    '@topos/plugin-assistant-channels',
    'connector.auth.begin',
    { provider: 'fixture', credential: { token: 'private' } },
    expect.anything(),
  );
  expect(rows[0]).toMatchObject({ receive: false, send: false, workspaceId: 'w' });
  expect(JSON.stringify(await connection.status(context))).not.toContain('private');
  await connection.disconnect(context);
  expect(rows).toEqual([]);
});
it('二维码授权、认证未完成与依赖缺失返回不可用，不保存半成品', async () => {
  const call = vi.fn(async (_owner: string, method: string) =>
    method === 'connector.list' ? { connections: [] } : { id: 'attempt', status: 'failed' },
  );
  const context = {
    home: '/tmp',
    workspaceId: 'w',
    peers: { call } as unknown as PluginPeerAccess,
  };
  const connection = createChannelConnectionControl(definition);
  expect(await connection.connect(context, {})).toMatchObject({ state: 'unavailable' });
  expect(call.mock.calls.some((row) => row[1] === 'connector.configure')).toBe(false);
  expect(
    await createChannelConnectionControl({ ...definition, auth: 'qr' }).connect(context, {}),
  ).toMatchObject({ state: 'unavailable' });
  expect(await connection.status({ home: '/tmp' })).toMatchObject({ state: 'unavailable' });
});

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { AssistantCenter } from '@/features/connectors/ui/AssistantCenter.js';
import { ExternalConnectorCenter } from '@/features/connectors/ui/ExternalConnectorCenter.js';
import { assistantChannelPort } from '@/features/connectors/model/assistant-channel-port.js';
import type { ConnectorPort } from '@/features/connectors/model/connector-port.js';
import type { AssistantProfile } from '@/features/connectors/model/assistant-types.js';

const profile: AssistantProfile = {
  id: 'a',
  name: '助理',
  revision: 1,
  workspaceId: 'w',
  sessionId: 'assistant-a',
  sandboxMode: 'read-only',
  enabled: true,
};
function portOf(): ConnectorPort {
  return {
    load: vi.fn().mockResolvedValue({
      catalog: [],
      connections: [],
      bindings: [],
      deliveries: [],
      workspaces: [],
    }),
    begin: vi.fn(),
    poll: vi.fn(),
    cancel: vi.fn(),
    configure: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),
    testSend: vi.fn(),
    retry: vi.fn(),
    assistants: {
      load: vi
        .fn()
        .mockResolvedValue({ assistants: [profile], workspaces: [{ id: 'w', name: '工作区' }] }),
      save: vi.fn().mockResolvedValue(profile),
      open: vi.fn().mockResolvedValue(profile),
      remove: vi.fn(),
    },
  };
}
it('助理入口打开持久会话，设置保存沿用版本和权限', async () => {
  const port = portOf();
  const open = vi.fn();
  render(<AssistantCenter port={port} onOpen={open} />);
  fireEvent.click(await screen.findByRole('button', { name: '打开对话' }));
  await waitFor(() => expect(open).toHaveBeenCalledWith(profile));
  fireEvent.click(screen.getByRole('button', { name: '设置' }));
  fireEvent.change(await screen.findByLabelText('名称'), { target: { value: '新名称' } });
  fireEvent.click(screen.getByRole('button', { name: /^保\s*存$/ }));
  await waitFor(() =>
    expect(port.assistants?.save).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'a',
        revision: 1,
        sandboxMode: 'read-only',
        name: '新名称',
      }),
    ),
  );
});
it('通道列表按助理隔离，配置不能扩大助理权限', async () => {
  const port = portOf();
  vi.mocked(port.load).mockResolvedValue({
    catalog: [],
    workspaces: [{ id: 'w', name: 'w' }],
    connections: [
      { id: 'one', assistantId: 'a' },
      { id: 'two', assistantId: 'b' },
    ] as never,
    bindings: [{ connectionId: 'one' }, { connectionId: 'two' }] as never,
    deliveries: [{ connectionId: 'one' }, { connectionId: 'two' }] as never,
  });
  const scoped = assistantChannelPort(port, profile);
  const listing = await scoped.load();
  expect(listing.connections.map((one) => one.id)).toEqual(['one']);
  expect(listing.bindings).toHaveLength(1);
  expect(listing.deliveries).toHaveLength(1);
  await scoped.configure('auth', {
    name: '通道',
    workspaceId: 'other',
    sandboxMode: 'workspace-write',
    receive: true,
    send: true,
    allowedSenders: ['member'],
    allowedGroups: [],
  });
  expect(port.configure).toHaveBeenCalledWith(
    'auth',
    expect.objectContaining({
      assistantId: 'a',
      workspaceId: 'w',
      sandboxMode: 'read-only',
    }),
    undefined,
  );
});
it('Canva 配置走外部 MCP 管理，不请求消息通道授权', async () => {
  const configureManaged = vi.fn().mockResolvedValue({});
  const port = {
    configureManaged,
    load: vi.fn().mockResolvedValue({ version: 1, servers: [] }),
    upsert: vi.fn(),
    remove: vi.fn(),
    setEnabled: vi.fn(),
    test: vi.fn(),
    activate: vi.fn(),
    import: vi.fn(),
  };
  render(<ExternalConnectorCenter port={port} />);
  fireEvent.click(screen.getAllByRole('button', { name: '配置连接' })[0]!);
  fireEvent.click(await screen.findByRole('button', { name: '保存并继续检测' }));
  await waitFor(() => expect(configureManaged).toHaveBeenCalledWith('canva', {}));
});

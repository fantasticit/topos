import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ChannelSettings } from '@/surface/ui/ChannelSettings.js';
import type { ConnectorPort } from '@/surface/model/connector-port.js';

afterEach(cleanup);
it('目录内配置真实凭据，失败不丢草稿，重试提交精确的权限与工作区', async () => {
  const definition = {
    id: 'provider',
    name: '项目通知',
    description: '本机消息接收',
    auth: 'credentials',
    setup: {
      credentialFields: [{ key: 'token', label: '令牌', secret: true, required: true }],
      senderMode: 'allowlist',
      requireAllowlist: true,
    },
    capabilities: { receiveTasks: true, reply: true, groups: true, sendProactive: 'supported' },
  };
  const begin = vi.fn().mockResolvedValue({ id: 'authorization', status: 'confirmed' });
  const configure = vi.fn().mockRejectedValueOnce(new Error('保存失败')).mockResolvedValue({});
  const port = {
    load: vi.fn().mockResolvedValue({
      catalog: [definition],
      connections: [],
      bindings: [],
      deliveries: [],
      workspaces: [{ id: 'work', name: '产品资料' }],
    }),
    begin,
    configure,
    cancel: vi.fn().mockResolvedValue({}),
  } as unknown as ConnectorPort;
  render(<ChannelSettings port={port} onOpen={vi.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: '配置连接' }));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(document.activeElement).toBe(screen.getByLabelText('令牌'));
  fireEvent.change(screen.getByLabelText('令牌'), { target: { value: 'private-token' } });
  fireEvent.click(screen.getByRole('button', { name: '验证并继续' }));
  await waitFor(() =>
    expect(begin).toHaveBeenCalledWith('provider', { token: 'private-token' }, undefined),
  );
  fireEvent.click(await screen.findByRole('button', { name: '保存连接' }));
  await screen.findByRole('alert');
  expect(configure.mock.calls[0]).toEqual([
    'authorization',
    expect.objectContaining({
      workspaceId: 'work',
      allowedSenders: [],
      allowedGroups: [],
      receive: true,
      send: true,
    }),
    undefined,
  ]);
  fireEvent.click(screen.getByRole('button', { name: '保存连接' }));
  await waitFor(() => expect(configure).toHaveBeenCalledTimes(2));
  expect(configure.mock.calls[1]).toEqual(configure.mock.calls[0]);
});

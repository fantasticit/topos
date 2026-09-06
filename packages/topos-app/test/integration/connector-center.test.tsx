import { ConnectorsPane } from '@/app/composition/AppPanes.js';
import { type ConnectorPort } from '@/features/connectors/model/connector-port.js';
import { ConnectorCenter } from '@/features/connectors/ui/ConnectorCenter.js';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

it('从目录进入授权，凭据验证成功后仍需用户保存配置', async () => {
  const configure = vi.fn().mockResolvedValue({});
  const begin = vi.fn().mockResolvedValue({
    id: 'a1',
    provider: 'wecom',
    status: 'confirmed',
    expiresAt: Date.now() + 300000,
    account: 'b1',
  });
  const port: ConnectorPort = {
    load: vi.fn().mockResolvedValue({
      catalog: [
        {
          id: 'wecom',
          name: '企业微信',
          description: '消息',
          auth: 'credentials',
          setup: {
            title: '接入企业微信智能机器人',
            instructions: '填写机器人凭据。',
            credentialFields: [
              { key: 'botId', label: '机器人 ID', secret: false, required: true },
              { key: 'secret', label: '机器人 Secret', secret: true, required: true },
            ],
            senderMode: 'authenticated-account',
          },
          capabilities: {
            receiveTasks: true,
            reply: true,
            sendProactive: 'supported',
            groups: true,
          },
        },
      ],
      connections: [],
      bindings: [],
      deliveries: [],
      workspaces: [{ id: 'w1', name: '工作区' }],
    }),
    begin,
    configure,
    poll: vi.fn(),
    cancel: vi.fn().mockResolvedValue({}),
    update: vi.fn(),
    remove: vi.fn(),
    testSend: vi.fn(),
    retry: vi.fn(),
  };
  render(<ConnectorCenter port={port} onCustom={vi.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: '查看企业微信连接器' }));
  fireEvent.click(screen.getByRole('button', { name: '添加连接' }));
  fireEvent.change(await screen.findByLabelText('机器人 ID'), { target: { value: 'b1' } });
  fireEvent.change(screen.getByLabelText('机器人 Secret'), { target: { value: 'secret' } });
  fireEvent.click(screen.getByRole('button', { name: '验证并继续' }));
  await waitFor(() =>
    expect(begin).toHaveBeenCalledWith('wecom', { botId: 'b1', secret: 'secret' }, undefined),
  );
  await screen.findByLabelText('任务工作区');
  expect(configure).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '保存连接' }));
  await waitFor(() => expect(configure).toHaveBeenCalledTimes(1));
  expect(configure.mock.calls[0]?.[1]).toMatchObject({ sandboxMode: 'workspace-write' });
});

it('插件独立页保留连接器入口并显示图标', async () => {
  const port: ConnectorPort = {
    load: vi.fn().mockResolvedValue({
      catalog: [],
      connections: [],
      bindings: [],
      deliveries: [],
      workspaces: [],
    }),
    begin: vi.fn(),
    configure: vi.fn(),
    poll: vi.fn(),
    cancel: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),
    testSend: vi.fn(),
    retry: vi.fn(),
  };
  const view = render(<ConnectorsPane page="plugins" connectors={port} />);
  const tabs = [...view.container.querySelectorAll('[data-tab]')].map((node) =>
    node.getAttribute('data-tab'),
  );
  expect(tabs).toEqual(['plugins', 'connectors']);
  expect(view.container.querySelector('[data-tab="connectors"]')?.getAttribute('data-icon')).toBe(
    'lucide',
  );
});

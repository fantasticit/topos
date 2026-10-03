// @vitest-environment jsdom
import { connectorDefinitions } from './connector-fixtures.js';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { ExternalConnectorCenter } from '@/surface/connectors/ExternalConnectorCenter.js';
import type { McpPort } from '@/surface/model/mcp-port.js';
afterEach(cleanup);
function portOf(): McpPort {
  return {
    listConnectors: vi.fn().mockResolvedValue(connectorDefinitions),
    load: vi.fn().mockResolvedValue({ version: 1, servers: [] }),
    upsert: vi.fn(),
    remove: vi.fn(),
    setEnabled: vi.fn(),
    test: vi.fn(),
    activate: vi.fn(),
    import: vi.fn(),
    configureManaged: vi.fn().mockResolvedValue({}),
  };
}
it('Notion 入口保存受管配置再进入检测管理，不提交应用凭据', async () => {
  const port = portOf();
  render(<ExternalConnectorCenter port={port} />);
  const user = userEvent.setup();
  await user.click(await screen.findByRole('button', { name: '配置连接 Notion' }));
  await user.click(await screen.findByRole('button', { name: '保存并继续检测' }));
  await waitFor(() => expect(port.configureManaged).toHaveBeenCalledWith('notion', {}));
  expect(port.activate).not.toHaveBeenCalled();
});
it('Canva 入口通过通用 OAuth 配置流程保存停用连接', async () => {
  const port = portOf();
  render(<ExternalConnectorCenter port={port} />);
  const user = userEvent.setup();
  await user.click(await screen.findByRole('button', { name: '配置连接 Canva' }));
  await user.click(await screen.findByRole('button', { name: '保存并继续检测' }));
  await waitFor(() => expect(port.configureManaged).toHaveBeenCalledWith('canva', {}));
  expect(port.activate).not.toHaveBeenCalled();
});
it('腾讯会议入口开始账号授权，取消只终止对应尝试', async () => {
  const port = portOf();
  Object.assign(port, {
    connectConnector: vi.fn().mockResolvedValue({
      id: 'attempt-1',
      phase: 'authorizing',
      url: 'https://meeting.tencent.com/marketplace/tencentmeeting-cli-auth.html?code=public',
    }),
    connectorStatus: vi.fn().mockResolvedValue({ id: 'attempt-1', phase: 'authorizing' }),
    cancelConnector: vi.fn().mockResolvedValue({ id: 'attempt-1', phase: 'cancelled' }),
  });
  render(<ExternalConnectorCenter port={port} />);
  const user = userEvent.setup();
  await user.click(await screen.findByRole('button', { name: '连接 腾讯会议' }));
  await waitFor(() => expect(port.connectConnector).toHaveBeenCalledOnce());
  await user.click(await screen.findByRole('button', { name: '取消连接' }));
  await waitFor(() =>
    expect(port.cancelConnector).toHaveBeenCalledWith('tencent-meeting', 'attempt-1'),
  );
  expect(port.configureManaged).not.toHaveBeenCalled();
});
it('目录接受未内置的提供方标识，并把同一标识传入通用授权与取消接口', async () => {
  const port = portOf();
  Object.assign(port, {
    listConnectors: vi.fn().mockResolvedValue([
      {
        id: 'custom-source',
        name: '自定义来源',
        description: '外部数据',
        serverIds: ['custom-instance'],
        setup: { kind: 'flow', introduction: '授权' },
      },
    ]),
    connectConnector: vi.fn().mockResolvedValue({ id: 'custom-attempt', phase: 'waiting' }),
    connectorStatus: vi.fn().mockResolvedValue({ id: 'custom-attempt', phase: 'waiting' }),
    cancelConnector: vi.fn().mockResolvedValue({ id: 'custom-attempt', phase: 'cancelled' }),
  });
  render(<ExternalConnectorCenter port={port} />);
  const user = userEvent.setup();
  await user.click(await screen.findByRole('button', { name: '连接 自定义来源' }));
  await waitFor(() => expect(port.connectConnector).toHaveBeenCalledWith('custom-source'));
  await user.click(await screen.findByRole('button', { name: '取消连接' }));
  await waitFor(() =>
    expect(port.cancelConnector).toHaveBeenCalledWith('custom-source', 'custom-attempt'),
  );
});
it('凭据型提供方使用通用秘密表单保存字段', async () => {
  const port = portOf();
  render(<ExternalConnectorCenter port={port} />);
  const user = userEvent.setup();
  await user.click(await screen.findByRole('button', { name: '配置连接 GitHub' }));
  const input = await screen.findByLabelText('细粒度访问令牌');
  expect(input.getAttribute('type')).toBe('password');
  await user.click(screen.getByRole('button', { name: '保存并继续检测' }));
  expect(await screen.findByText('请填写细粒度访问令牌')).toBeTruthy();
  expect(screen.queryByText('配置未保存，请重试。')).toBeNull();
  expect(port.configureManaged).not.toHaveBeenCalled();
  await user.type(input, 'github_pat_public-test-value{Enter}');
  await waitFor(() =>
    expect(port.configureManaged).toHaveBeenCalledWith('github', {
      token: 'github_pat_public-test-value',
    }),
  );
});

it('提供方图片无法加载时退回通用连接器图标', async () => {
  const port = portOf();
  Object.assign(port, {
    listConnectors: vi
      .fn()
      .mockResolvedValue([{ ...connectorDefinitions[1], icon: 'data:image/png;base64,broken' }]),
  });
  const view = render(<ExternalConnectorCenter port={port} />);
  await screen.findByRole('button', { name: '配置连接 Notion' });
  const image = view.container.querySelector('img');
  expect(image).toBeTruthy();
  fireEvent.error(image!);
  await waitFor(() => expect(view.container.querySelector('img')).toBeNull());
  expect(
    screen.getByRole('heading', { name: 'Notion' }).parentElement?.querySelector('svg'),
  ).toBeTruthy();
});

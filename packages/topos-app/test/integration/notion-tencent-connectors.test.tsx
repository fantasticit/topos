import { connectorDefinitions } from '@/../test/connector-fixtures.js';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { ExternalConnectorCenter } from '@/features/connectors/ui/ExternalConnectorCenter.js';
import type { McpPort } from '@/features/mcp/model/mcp-port.js';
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
  await user.click(await screen.findByRole('button', { name: '连接 Notion' }));
  await user.click(await screen.findByRole('button', { name: '保存并继续检测' }));
  await waitFor(() => expect(port.configureManaged).toHaveBeenCalledWith('notion', {}));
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
        setup: { kind: 'flow', introduction: '授权', steps: [] },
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

// @vitest-environment jsdom
import { connectorDefinitions } from './connector-fixtures.js';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { McpConnectorSetup } from '@/surface/connectors/McpConnectorSetup.js';
import type { McpPort } from '@/surface/model/mcp-port.js';
afterEach(cleanup);
function portOf(): McpPort {
  return {
    load: vi.fn(),
    upsert: vi.fn(),
    remove: vi.fn(),
    setEnabled: vi.fn(),
    test: vi.fn(),
    activate: vi.fn(),
    import: vi.fn(),
    connectConnector: vi.fn().mockResolvedValue({
      id: 'attempt',
      phase: 'creating-app',
      url: 'https://open.feishu.cn/page/cli?user_code=code',
    }),
    connectorStatus: vi.fn().mockResolvedValue({
      id: 'attempt',
      phase: 'creating-app',
      url: 'https://open.feishu.cn/page/cli?user_code=code',
    }),
    cancelConnector: vi.fn().mockResolvedValue(null),
  };
}
it('连接过程展示官方授权入口，取消按当前尝试关闭，不写应用凭据', async () => {
  const port = portOf();
  const close = vi.fn();
  render(
    <McpConnectorSetup
      definition={connectorDefinitions[0]!}
      port={port}
      onClose={close}
      onConnected={vi.fn()}
    />,
  );
  const link = await screen.findByRole('link');
  expect(link.getAttribute('href')).toBe('https://open.feishu.cn/page/cli?user_code=code');
  fireEvent.click(screen.getByRole('button', { name: '取消连接' }));
  await waitFor(() => expect(port.cancelConnector).toHaveBeenCalledWith('feishu', 'attempt'));
  expect(port.upsert).not.toHaveBeenCalled();
  expect(close).toHaveBeenCalledOnce();
});
it('旧尝试的完成状态不能覆盖当前授权', async () => {
  const port = portOf();
  vi.mocked(port.connectorStatus!).mockResolvedValue({ id: 'older', phase: 'ready' });
  const connected = vi.fn();
  render(
    <McpConnectorSetup
      definition={connectorDefinitions[0]!}
      port={port}
      onClose={vi.fn()}
      onConnected={connected}
    />,
  );
  await waitFor(() => expect(port.connectorStatus).toHaveBeenCalled());
  expect(connected).not.toHaveBeenCalled();
  expect(screen.getByRole('link')).toBeDefined();
});

it('宿主能力刷新产生新的端口对象时保留正在等待的扫码流程', async () => {
  const port = portOf();
  const view = render(
    <McpConnectorSetup
      definition={connectorDefinitions[0]!}
      port={port}
      onClose={vi.fn()}
      onConnected={vi.fn()}
    />,
  );
  await screen.findByRole('link');
  view.rerender(
    <McpConnectorSetup
      definition={connectorDefinitions[0]!}
      port={{ ...port }}
      onClose={vi.fn()}
      onConnected={vi.fn()}
    />,
  );
  expect(port.cancelConnector).not.toHaveBeenCalled();
  expect(port.connectConnector).toHaveBeenCalledOnce();
});

it('授权链接通过插件表面的通用外链能力打开', async () => {
  const port = { ...portOf(), openExternal: vi.fn().mockResolvedValue(undefined) };
  render(
    <McpConnectorSetup
      definition={connectorDefinitions[0]!}
      port={port}
      onClose={vi.fn()}
      onConnected={vi.fn()}
    />,
  );
  fireEvent.click(await screen.findByRole('link'));
  await waitFor(() =>
    expect(port.openExternal).toHaveBeenCalledWith(
      'https://open.feishu.cn/page/cli?user_code=code',
    ),
  );
});

it('系统浏览器打开失败会提示错误且保留重试入口', async () => {
  const port = {
    ...portOf(),
    openExternal: vi.fn().mockRejectedValue(new Error('open failed')),
  };
  render(
    <McpConnectorSetup
      definition={connectorDefinitions[0]!}
      port={port}
      onClose={vi.fn()}
      onConnected={vi.fn()}
    />,
  );
  fireEvent.click(await screen.findByRole('link'));
  await screen.findByRole('alert');
  expect(screen.getByRole('link').getAttribute('href')).toBe(
    'https://open.feishu.cn/page/cli?user_code=code',
  );
});

it('宿主确认取消前，重复点击只提交一次取消', async () => {
  const port = portOf();
  const close = vi.fn();
  let finish!: () => void;
  vi.mocked(port.cancelConnector!).mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = () => resolve(null);
      }),
  );
  render(
    <McpConnectorSetup
      definition={connectorDefinitions[0]!}
      port={port}
      onClose={close}
      onConnected={vi.fn()}
    />,
  );
  await screen.findByRole('link');
  const cancel = screen.getByRole('button', { name: '取消连接' });
  fireEvent.click(cancel);
  fireEvent.click(cancel);
  expect(port.cancelConnector).toHaveBeenCalledTimes(1);
  expect(close).not.toHaveBeenCalled();
  finish();
  await waitFor(() => expect(close).toHaveBeenCalledOnce());
});

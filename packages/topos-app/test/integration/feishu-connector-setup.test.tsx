import { connectorDefinitions } from '@/../test/connector-fixtures.js';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { McpConnectorSetup } from '@/features/connectors/ui/McpConnectorSetup.js';
import type { McpPort } from '@/features/mcp/model/mcp-port.js';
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

it('桌面授权链接调用系统外链命令', async () => {
  const invoke = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('__TAURI_INTERNALS__', { invoke });
  try {
    render(
      <McpConnectorSetup
        definition={connectorDefinitions[0]!}
        port={portOf()}
        onClose={vi.fn()}
        onConnected={vi.fn()}
      />,
    );
    fireEvent.click(await screen.findByRole('link'));
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith('open_external', {
        url: 'https://open.feishu.cn/page/cli?user_code=code',
      }),
    );
  } finally {
    vi.unstubAllGlobals();
  }
});

it('系统浏览器打开失败会提示错误且保留重试入口', async () => {
  vi.stubGlobal('__TAURI_INTERNALS__', {
    invoke: vi.fn().mockRejectedValue(new Error('open failed')),
  });
  try {
    render(
      <McpConnectorSetup
        definition={connectorDefinitions[0]!}
        port={portOf()}
        onClose={vi.fn()}
        onConnected={vi.fn()}
      />,
    );
    fireEvent.click(await screen.findByRole('link'));
    await screen.findByRole('alert');
    expect(screen.getByRole('link').getAttribute('href')).toBe(
      'https://open.feishu.cn/page/cli?user_code=code',
    );
  } finally {
    vi.unstubAllGlobals();
  }
});

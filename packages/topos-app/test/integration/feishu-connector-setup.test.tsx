import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { FeishuConnectorSetup } from '@/features/connectors/ui/FeishuConnectorSetup.js';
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
    connectFeishu: vi.fn().mockResolvedValue({
      id: 'attempt',
      phase: 'creating-app',
      url: 'https://open.feishu.cn/page/cli?user_code=code',
    }),
    feishuStatus: vi.fn().mockResolvedValue({
      id: 'attempt',
      phase: 'creating-app',
      url: 'https://open.feishu.cn/page/cli?user_code=code',
    }),
    cancelFeishu: vi.fn().mockResolvedValue(null),
  };
}
it('连接过程展示官方授权入口，取消按当前尝试关闭，不写应用凭据', async () => {
  const port = portOf();
  const close = vi.fn();
  render(<FeishuConnectorSetup port={port} onClose={close} onConnected={vi.fn()} />);
  const link = await screen.findByRole('link');
  expect(link.getAttribute('href')).toBe('https://open.feishu.cn/page/cli?user_code=code');
  fireEvent.click(screen.getByRole('button', { name: '取消连接' }));
  await waitFor(() => expect(port.cancelFeishu).toHaveBeenCalledWith('attempt'));
  expect(port.upsert).not.toHaveBeenCalled();
  expect(close).toHaveBeenCalledOnce();
});
it('旧尝试的完成状态不能覆盖当前授权', async () => {
  const port = portOf();
  vi.mocked(port.feishuStatus!).mockResolvedValue({ id: 'older', phase: 'ready' });
  const connected = vi.fn();
  render(<FeishuConnectorSetup port={port} onClose={vi.fn()} onConnected={connected} />);
  await waitFor(() => expect(port.feishuStatus).toHaveBeenCalled());
  expect(connected).not.toHaveBeenCalled();
  expect(screen.getByRole('link')).toBeDefined();
});

it('宿主能力刷新产生新的端口对象时保留正在等待的扫码流程', async () => {
  const port = portOf();
  const view = render(<FeishuConnectorSetup port={port} onClose={vi.fn()} onConnected={vi.fn()} />);
  await screen.findByRole('link');
  view.rerender(
    <FeishuConnectorSetup port={{ ...port }} onClose={vi.fn()} onConnected={vi.fn()} />,
  );
  expect(port.cancelFeishu).not.toHaveBeenCalled();
  expect(port.connectFeishu).toHaveBeenCalledOnce();
});

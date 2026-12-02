import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
import { CaptureWorkspace } from '@/surface/CaptureWorkspace.js';
import { LocalInputSettings } from '@/surface/LocalInputSettings.js';
import { createLocalInputControl } from '@/control.js';
afterEach(cleanup);
it('端口缺席时不能触发截图，设备抽屉不伪造物理设备', async () => {
  const callControl = vi.fn().mockResolvedValue({ ready: false });
  const client = { callControl } as unknown as PluginSurfaceClient;
  const view = render(<CaptureWorkspace client={client} />);
  await waitFor(() => expect(callControl).toHaveBeenCalledTimes(1));
  expect(screen.getByRole('button', { name: '选择屏幕区域' })).toHaveProperty('disabled', true);
  view.unmount();
  render(<LocalInputSettings client={client} />);
  fireEvent.click(screen.getByRole('button', { name: '管理配件' }));
  expect(await screen.findByRole('dialog')).toBeTruthy();
  expect(callControl.mock.calls.every((one) => one[0] === 'local-input.readiness')).toBe(true);
});
it('真实控制面返回的截图可以审阅并丢弃，清除其捕获标识', async () => {
  const capture = vi.fn(async () => ({
    bytes: new Uint8Array([1]),
    mediaType: 'image/png',
    width: 1,
    height: 1,
  }));
  const runtime = createLocalInputControl({ capture, insert: vi.fn() });
  const callControl = vi.fn((method: string, params: Record<string, unknown> = {}) =>
    runtime.control.handle({ home: '/tmp', userId: 'u', workspaceId: 'w' }, method, params),
  );
  render(<CaptureWorkspace client={{ callControl } as unknown as PluginSurfaceClient} />);
  const begin = screen.getByRole('button', { name: '选择屏幕区域' });
  await waitFor(() => expect(begin).toHaveProperty('disabled', false));
  fireEvent.click(begin);
  expect(await screen.findByRole('img', { name: '本机截图' })).toBeTruthy();
  const requestId = callControl.mock.calls.find(
    (one) => one[0] === 'local-input.capture.start',
  )?.[1]?.id;
  fireEvent.click(screen.getByRole('button', { name: /丢\s*弃/ }));
  await waitFor(() =>
    expect(callControl).toHaveBeenCalledWith('local-input.capture.cancel', { id: requestId }),
  );
  expect(screen.queryByRole('img', { name: '本机截图' })).toBeNull();
  expect(capture).toHaveBeenCalledTimes(1);
});

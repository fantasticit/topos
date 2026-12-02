import { desktopUpdateAdapter } from '@/platform/desktop/desktop-system.js';
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useOnlineUpdate } from '@/features/diagnostics/application/use-online-update.js';
afterEach(() => {
  vi.unstubAllGlobals();
});
it('检查结果不能被先发出的只读响应覆盖，下载和安装走原生命令', async () => {
  let resolveRead: (value: unknown) => void = () => undefined;
  const invoke = vi.fn(async (_command: string, params: Record<string, unknown>) => {
    if (params.action === 'read') {
      return new Promise((resolve) => {
        resolveRead = resolve;
      });
    }
    if (params.action === 'check') {
      return { phase: 'available', route: 'signed', candidate: { version: '1.2.0', notes: '' } };
    }
    if (params.action === 'download') {
      return { phase: 'ready', route: 'signed' };
    }
    return { phase: 'installing', route: 'signed' };
  });
  vi.stubGlobal('__TAURI_INTERNALS__', { invoke });
  const adapter = desktopUpdateAdapter();
  const { result } = renderHook(() => useOnlineUpdate(true, adapter));
  await waitFor(() => expect(invoke).toHaveBeenCalledWith('desktop_update', { action: 'read' }));
  await act(async () => {
    await result.current.execute('check');
  });
  await act(async () => {
    resolveRead({ phase: 'idle' });
  });
  expect(result.current.state.phase).toBe('available');
  await act(async () => {
    await result.current.execute('download');
  });
  expect(result.current.state.phase).toBe('ready');
  await act(async () => {
    await result.current.execute('install');
  });
  expect(result.current.state.phase).toBe('installing');
  expect(invoke).toHaveBeenCalledWith('desktop_update', { action: 'install' });
});
it('原生请求失败后可手动重试，无桌面能力时不调用更新', async () => {
  const invoke = vi
    .fn()
    .mockRejectedValueOnce(new Error('断开'))
    .mockRejectedValueOnce(new Error('断开'))
    .mockResolvedValue({ phase: 'current' });
  vi.stubGlobal('__TAURI_INTERNALS__', { invoke });
  const adapter = desktopUpdateAdapter();
  const { result } = renderHook(() => useOnlineUpdate(true, adapter));
  await waitFor(() => expect(invoke).toHaveBeenCalledTimes(1));
  await act(async () => {
    await result.current.execute('check');
  });
  expect(result.current.state.phase).toBe('failed');
  await act(async () => {
    await result.current.execute('check');
  });
  expect(result.current.state.phase).toBe('current');
});

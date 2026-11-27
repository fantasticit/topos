// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
import { useResourceNavigation } from '@/surface/use-resource-navigation.js';

afterEach(cleanup);
it('使用宿主签发的资源句柄跳转，失败可重试', async () => {
  const call = vi
    .fn()
    .mockResolvedValueOnce({ targets: { resources: 'opaque-resource' } })
    .mockRejectedValueOnce(new Error('disconnected'))
    .mockResolvedValueOnce({});
  const client = { call } as unknown as PluginSurfaceClient;
  const { result } = renderHook(() => useResourceNavigation(client));
  await waitFor(() => expect(result.current.available).toBe(true));
  act(() => result.current.open());
  await waitFor(() => expect(result.current.failed).toBe(true));
  expect(call).toHaveBeenLastCalledWith('navigation.open', { handle: 'opaque-resource' });
  act(() => result.current.open());
  await waitFor(() => expect(result.current.failed).toBe(false));
  expect(call).toHaveBeenCalledTimes(3);
});
it('没有句柄时不发起无效跳转', async () => {
  const call = vi.fn().mockResolvedValue({ targets: {} });
  const { result } = renderHook(() =>
    useResourceNavigation({ call } as unknown as PluginSurfaceClient),
  );
  await act(async () => {});
  expect(result.current.available).toBe(false);
  act(() => result.current.open());
  expect(call).toHaveBeenCalledTimes(1);
});

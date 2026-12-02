import { expect, it, vi } from 'vitest';
import { waitFor } from '@testing-library/react';
import { bindSurfacePort } from '@/app/routing/plugin-surface-port.js';
import { SurfaceNotVisibleError } from '@/app/routing/plugin-surface-activity.js';
it.each([
  [new SurfaceNotVisibleError('测试隐藏'), 'PLUGIN_SURFACE_NOT_VISIBLE'],
  [
    Object.assign(new Error('测试失效'), { code: 'PLUGIN_SESSION_REVOKED' }),
    'PLUGIN_SESSION_REVOKED',
  ],
  [
    Object.assign(new Error('测试未知'), { code: '/private/test' }),
    'PLUGIN_SURFACE_REQUEST_FAILED',
  ],
])('传输保留稳定错误分类，不转发不受信任的任意错误对象', async (error, code) => {
  const port = {
    postMessage: vi.fn(),
    start: vi.fn(),
    close: vi.fn(),
    onmessage: null as ((event: { data: unknown }) => void) | null,
  };
  const close = bindSurfacePort(port as unknown as MessagePort, async () => {
    throw error;
  });
  port.onmessage?.({
    data: { kind: 'topos.surface.request', requestId: 'r1', capability: 'control.call', input: {} },
  });
  await waitFor(() => expect(port.postMessage).toHaveBeenCalled());
  expect(port.postMessage.mock.calls[0]?.[0].outcome).toMatchObject({ ok: false, code });
  close();
});

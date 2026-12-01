/**
 * 宿主错误的真实形态是 JSON-RPC 失败：数字 `code` 加 `data.code` 稳定码。两条界面路径（独占端口与
 * 同进程嵌入）都必须把稳定码交给插件界面，且给出的形状一致；路径式或非法码一律拒收。
 */
import { waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import { RpcError } from '@/platform/host/rpc-client.js';
import { createEmbeddedSurfaceClient } from '@/app/routing/plugin-surface-embedded-client.js';
import { bindSurfacePort } from '@/app/routing/plugin-surface-port.js';
import type { SurfaceTopicBridge } from '@/app/routing/plugin-surface-topics.js';

const CASES = [
  [
    new RpcError(-32000, '示例失败', { code: 'PLUGIN_CONTROL_UNAVAILABLE' }),
    'PLUGIN_CONTROL_UNAVAILABLE',
  ],
  [
    new RpcError(-32602, '示例失败', { code: 'PROCESS_EXECUTABLE_NOT_FOUND' }),
    'PROCESS_EXECUTABLE_NOT_FOUND',
  ],
  [new RpcError(-32000, '示例失败', { code: '/private/示例' }), 'PLUGIN_SURFACE_REQUEST_FAILED'],
  [new RpcError(-32000, '示例失败'), 'PLUGIN_SURFACE_REQUEST_FAILED'],
] as const;

it.each(CASES)('独占端口按 data.code 保留宿主稳定码：%#', async (error, code) => {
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

it.each(CASES)('嵌入路径给插件界面的错误码与独占端口同值：%#', async (error, code) => {
  const topics = {
    subscribe: vi.fn(async () => undefined),
    unsubscribe: vi.fn(),
    dispose: vi.fn(),
  } as unknown as SurfaceTopicBridge;
  const { client } = createEmbeddedSurfaceClient({
    topics,
    perform: async () => {
      throw error;
    },
  });
  const failure = await client.call('control.call', {}).then(
    () => undefined,
    (reason: unknown) => reason,
  );
  expect((failure as { code?: unknown }).code).toBe(code);
});

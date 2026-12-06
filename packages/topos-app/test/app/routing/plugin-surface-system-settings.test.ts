import { afterEach, expect, it, vi } from 'vitest';
import { performRequest } from '@/app/routing/plugin-surface-request.js';

afterEach(() => vi.unstubAllGlobals());

function requester() {
  const surface = { lifecycle: 'runtime', id: 'surface', pluginId: 'neutral-owner' } as Parameters<
    typeof performRequest
  >[1];
  const channel = {
    topics: {
      subscribe: vi.fn(),
      unsubscribe: vi.fn(),
      suspend: vi.fn(),
      resume: vi.fn(),
      refresh: vi.fn(),
      dispose: vi.fn(),
    },
  };
  return (input: Record<string, unknown>) =>
    performRequest(
      { call: vi.fn() },
      surface,
      'session',
      {},
      { capability: 'system.openSettings', input },
      channel,
    );
}

it('系统设置请求只把固定节名交给原生命令，非法节名在到达原生前被拒绝', async () => {
  const invoke = vi.fn(async () => undefined);
  vi.stubGlobal('__TAURI_INTERNALS__', { invoke });
  const request = requester();
  expect(await request({ section: 'microphone' })).toEqual({ accepted: true });
  expect(invoke).toHaveBeenCalledWith('open_system_settings', { section: 'microphone' });
  await expect(request({ section: 'x-apple.systempreferences:' })).rejects.toThrow();
  expect(invoke).toHaveBeenCalledTimes(1);
});

it('没有原生壳时拒绝，界面据此收起按钮', async () => {
  await expect(requester()({ section: 'microphone' })).rejects.toThrow();
});

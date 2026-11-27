import { afterEach, expect, it, vi } from 'vitest';
import { performRequest } from '@/app/routing/plugin-surface-request.js';
import { appearanceSurfacePortOf } from '@/app/composition/appearance-surface-port.js';
import { initialState } from '@/app/composition/app-state.js';

afterEach(() => vi.unstubAllGlobals());
it('真实外观平台请求接到原生命令，非法路径在到达原生前被拒绝', async () => {
  const invoke = vi.fn(async (command: string) =>
    command === 'desktop_dock_state'
      ? {
          supported: true,
          effectiveAssetId: 'default',
          choices: ['default', 'portrait'],
          additionalAssetsAvailable: true,
        }
      : undefined,
  );
  vi.stubGlobal('__TAURI_INTERNALS__', { invoke });
  const appearance = appearanceSurfacePortOf(
    initialState(),
    vi.fn(),
    vi.fn(async () => undefined),
  );
  const bridge = { call: vi.fn() };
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
  const request = (capability: string, input = {}) =>
    performRequest(bridge, surface, 'session', { appearance }, { capability, input }, channel);
  expect(await request('appearance.dockState')).toMatchObject({ supported: true });
  await request('appearance.selectDockIcon', { assetId: 'portrait' });
  expect(invoke).toHaveBeenCalledWith('desktop_dock_select', { assetId: 'portrait' });
  await expect(request('appearance.selectDockIcon', { assetId: '../icon.png' })).rejects.toThrow();
  expect(invoke.mock.calls.filter(([command]) => command === 'desktop_dock_select')).toHaveLength(
    1,
  );
  expect(bridge.call).not.toHaveBeenCalled();
});

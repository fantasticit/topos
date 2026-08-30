import { afterEach, expect, it, vi } from 'vitest';
import { createHostActions } from '@/host-actions.js';
import { appUiExtensions } from '@/ui-extensions.js';
import { disposePluginSurface, loadPluginSurfaces } from '@/plugin-surface.js';
import { createFakeHost } from '@/../test/fake-host.js';
import type { UiOwnerRegistrar } from '@topos/ui-extension';
import type { LiveAction } from '@/live-state.js';

const owner = 'revoke-fixture';
afterEach(() => disposePluginSurface(owner));
async function install() {
  const dispose = vi.fn();
  const outcomes = await loadPluginSurfaces({
    plugins: [{ id: owner, state: 'trusted', loaded: true }],
    probe: async () => 200,
    importModule: async () => ({
      owner,
      activateUi(registrar: UiOwnerRegistrar) {
        registrar.register('composer.action', {
          id: `${owner}:action`,
          label: 'Fixture',
          mount: () => undefined,
        });
        return dispose;
      },
    }),
  });
  expect(outcomes[0]?.loaded).toBe(true);
  return dispose;
}
it('撤销插件授权后同轮刷新清单并释放已挂载的界面贡献', async () => {
  const dispose = await install();
  const bridge = createFakeHost();
  const inner = bridge.call.bind(bridge);
  bridge.call = async (method, params) => {
    if (method === 'plugin.kernel.revoke') {
      return { wasLoaded: true, restartRequired: false };
    }
    if (method === 'plugin.kernel.list') {
      return { plugins: [], rejected: [] };
    }
    return inner(method, params);
  };
  await createHostActions(bridge, 'w', () => undefined).revokeKernelPlugin(owner);
  expect(dispose).toHaveBeenCalledOnce();
  expect(appUiExtensions.list('composer.action').some((one) => one.owner === owner)).toBe(false);
});
it('撤销失败保留界面并报告失败，不向用户伪报已停用', async () => {
  const dispose = await install();
  const bridge = createFakeHost();
  bridge.call = vi.fn(async () => {
    throw new Error('拒绝撤销');
  });
  const actions: LiveAction[] = [];
  expect(
    await createHostActions(bridge, 'w', (action) => actions.push(action)).revokeKernelPlugin(
      owner,
    ),
  ).toBeUndefined();
  expect(dispose).not.toHaveBeenCalled();
  expect(actions.some((action) => action.type === 'error')).toBe(true);
});

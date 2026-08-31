import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { UiModule, UiServicesFactory } from '@topos/ui-extension';
import { loadPluginSurfaces, disposePluginSurface } from '@/plugin-surface.js';
import { appUiExtensions, appUiModuleHost, appPresentations } from '@/ui-extensions.js';
import { useUiModuleConnections } from '@/use-ui-module-connections.js';
import type { CapabilityRow } from '@/live-state.js';

const owner = 'enable-wire';
const secondOwner = 'enable-wire-second';
const services: UiServicesFactory = () => ({});
const pluginOf = (id: string) => ({ id, state: 'trusted' as const, loaded: true });
const capabilitiesOf = (...enabled: boolean[]): CapabilityRow[] =>
  enabled.map((value, index) => ({
    id: `capability-${index}`,
    packageName: owner,
    enabled: value,
    selfEnabled: value,
  }));
function moduleOf(id: string, connect = vi.fn()): UiModule {
  return {
    owner: id,
    connect,
    presentation: {
      tools: { [`${id}_tool`]: { label: id, tone: 'neutral', icon: 'tool', output: 'plain' } },
    },
    activateUi(registrar) {
      registrar.register('nav.item', {
        id: `${id}:nav`,
        label: id,
        route: `plugin:${id}:main`,
        mount: () => undefined,
      });
    },
  };
}
const ownNav = () => appUiExtensions.list('nav.item').filter((item) => item.owner === owner);
afterEach(async () => {
  cleanup();
  disposePluginSurface(owner);
  disposePluginSurface(secondOwner);
  await appUiModuleHost.setEnabled(owner, true);
  await appUiModuleHost.setEnabled(secondOwner, true);
});

it('能力清单先到且为禁用时，迟到的真实动态模块不贡献座位、呈现或连接', async () => {
  const connect = vi.fn();
  let finish!: (module: UiModule) => void;
  const importing = vi.fn(
    () =>
      new Promise<UiModule>((resolve) => {
        finish = resolve;
      }),
  );
  renderHook(() => useUiModuleConnections(services, capabilitiesOf(false)));
  const pending = loadPluginSurfaces({
    plugins: [pluginOf(owner)],
    probe: async () => 200,
    importModule: importing,
  });
  await vi.waitFor(() => expect(importing).toHaveBeenCalledOnce());
  await act(async () => {
    finish(moduleOf(owner, connect));
    await pending;
  });
  expect(appUiModuleHost.module(owner)).toBeDefined();
  expect(ownNav()).toHaveLength(0);
  expect(appPresentations.tool(`${owner}_tool`)).toBeUndefined();
  expect(connect).not.toHaveBeenCalled();
});

it('批准另一个插件引起全量重装时，未变化的禁用清单仍阻止旧插件复活', async () => {
  const connect = vi.fn();
  const importModule = vi.fn(async () => moduleOf(owner, connect));
  await loadPluginSurfaces({ plugins: [pluginOf(owner)], probe: async () => 200, importModule });
  const capabilities = capabilitiesOf(false);
  renderHook(() => useUiModuleConnections(services, capabilities));
  expect(ownNav()).toHaveLength(0);
  connect.mockClear();
  await act(async () => {
    await loadPluginSurfaces({
      plugins: [pluginOf(owner), pluginOf(secondOwner)],
      probe: async () => 200,
      importModule: vi
        .fn()
        .mockResolvedValueOnce(moduleOf(owner, connect))
        .mockResolvedValueOnce(moduleOf(secondOwner)),
    });
  });
  expect(ownNav()).toHaveLength(0);
  expect(connect).not.toHaveBeenCalled();
  expect(appUiExtensions.list('nav.item').some((item) => item.owner === secondOwner)).toBe(true);
});

it('同owner多能力必须全部启用，不能由最后一项覆盖禁用结论', async () => {
  await loadPluginSurfaces({
    plugins: [pluginOf(owner)],
    probe: async () => 200,
    importModule: async () => moduleOf(owner),
  });
  const view = renderHook(({ capabilities }) => useUiModuleConnections(services, capabilities), {
    initialProps: { capabilities: capabilitiesOf(false, true) },
  });
  await act(async () => undefined);
  expect(ownNav()).toHaveLength(0);
  view.rerender({ capabilities: capabilitiesOf(true, false) });
  expect(ownNav()).toHaveLength(0);
  view.rerender({ capabilities: capabilitiesOf(true, true) });
  await vi.waitFor(() => expect(ownNav()).toHaveLength(1));
});

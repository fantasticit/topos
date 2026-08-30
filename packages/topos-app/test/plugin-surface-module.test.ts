import { afterEach, expect, it, vi } from 'vitest';
import { disposePluginSurface, loadPluginSurfaces, pluginAssetUrl } from '@/plugin-surface.js';
import { appPresentations, appUiExtensions, appUiModuleHost } from '@/ui-extensions.js';
import type { UiOwnerRegistrar } from '@topos/ui-extension';

const owner = 'surface-fixture';
const plugin = {
  id: owner,
  state: 'trusted' as const,
  loaded: true,
  registers: { ui: ['dist/ui/bundle.js'] },
};
afterEach(() => {
  disposePluginSurface(owner);
  appUiModuleHost.setServices(undefined);
});
it('同名插件重新批准新内容时使用新模块标识，不能命中旧ESM缓存', async () => {
  const importModule = vi.fn(async (_url: string) => ({ owner, activateUi: () => undefined }));
  for (const digest of ['first', 'second']) {
    await loadPluginSurfaces({
      plugins: [{ ...plugin, digest }],
      probe: async () => 200,
      importModule,
    });
  }
  expect(importModule.mock.calls.map(([url]) => url)).toEqual([
    `${pluginAssetUrl(owner, 'dist/ui/bundle.js')}?v=first`,
    `${pluginAssetUrl(owner, 'dist/ui/bundle.js')}?v=second`,
  ]);
});
it('从已声明入口装载完整模块，样式、呈现和连接随卸载一起撤销', async () => {
  const styleDispose = vi.fn();
  const connectionDispose = vi.fn();
  const connect = vi.fn(() => connectionDispose);
  const loadStyle = vi.fn(async () => styleDispose);
  const importModule = vi.fn(async () => ({
    owner,
    styles: ['dist/ui/bundle.css'],
    connect,
    presentation: {
      tools: { fixture_tool: { label: 'Fixture', tone: 'neutral', icon: 'tool', output: 'plain' } },
    },
    activateUi(registrar: UiOwnerRegistrar) {
      registrar.register('nav.item', {
        id: `${owner}:nav`,
        label: 'Fixture',
        route: `plugin:${owner}:main`,
        mount: () => undefined,
      });
    },
  }));
  appUiModuleHost.setServices(() => ({}));
  const outcomes = await loadPluginSurfaces({
    plugins: [plugin],
    probe: async () => 200,
    importModule,
    loadStyle,
  });
  expect(outcomes[0]?.loaded).toBe(true);
  expect(importModule).toHaveBeenCalledWith(pluginAssetUrl(owner, 'dist/ui/bundle.js'));
  expect(loadStyle).toHaveBeenCalledWith(
    pluginAssetUrl(owner, 'dist/ui/bundle.css'),
    expect.any(AbortSignal),
  );
  expect(connect).toHaveBeenCalledOnce();
  expect(appPresentations.tool('fixture_tool')?.owner).toBe(owner);
  disposePluginSurface(owner);
  expect(styleDispose).toHaveBeenCalledOnce();
  expect(connectionDispose).toHaveBeenCalledOnce();
  expect(appPresentations.tool('fixture_tool')).toBeUndefined();
  expect(appUiExtensions.list('nav.item').some((item) => item.owner === owner)).toBe(false);
});
it('未声明UI入口时不探测，不把没有界面当作故障', async () => {
  const probe = vi.fn(async () => 200);
  const outcomes = await loadPluginSurfaces({
    plugins: [{ ...plugin, registers: { ui: [] } }],
    probe,
  });
  expect(probe).not.toHaveBeenCalled();
  expect(outcomes[0]).toMatchObject({ absent: true, loaded: false });
});
it('模块声明的owner不得借用另一个插件的身份', async () => {
  const outcomes = await loadPluginSurfaces({
    plugins: [plugin],
    probe: async () => 200,
    importModule: async () => ({ owner: 'another', activateUi: vi.fn() }),
  });
  expect(outcomes[0]?.loaded).toBe(false);
  expect(appUiModuleHost.module(owner)).toBeUndefined();
});
it('样式加载失败撤销已装载样式，不提交插件座位', async () => {
  const dispose = vi.fn();
  const activateUi = vi.fn();
  const outcomes = await loadPluginSurfaces({
    plugins: [plugin],
    probe: async () => 200,
    importModule: async () => ({ owner, activateUi, styles: ['a.css', 'b.css'] }),
    loadStyle: vi.fn().mockResolvedValueOnce(dispose).mockRejectedValueOnce(new Error('css')),
  });
  expect(outcomes[0]?.loaded).toBe(false);
  expect(dispose).toHaveBeenCalledOnce();
  expect(activateUi).not.toHaveBeenCalled();
});
it('异步导入期间撤销授信，迟到的模块不得重新装载', async () => {
  let finish!: (value: unknown) => void;
  const imported = new Promise<unknown>((resolve) => {
    finish = resolve;
  });
  const importing = vi.fn(() => imported);
  const pending = loadPluginSurfaces({
    plugins: [plugin],
    probe: async () => 200,
    importModule: importing,
  });
  await vi.waitFor(() => expect(importing).toHaveBeenCalledOnce());
  await loadPluginSurfaces({ plugins: [{ ...plugin, state: 'changed' }], probe: async () => 403 });
  finish({ owner, activateUi: vi.fn() });
  expect((await pending)[0]?.loaded).toBe(false);
  expect(appUiModuleHost.module(owner)).toBeUndefined();
});

it('样式仍在装载时撤销立即解除等待，迟到的资源也被清理', async () => {
  let finish!: (off: () => void) => void;
  const dispose = vi.fn();
  const activateUi = vi.fn();
  const loadStyle = vi.fn(
    () =>
      new Promise<() => void>((resolve) => {
        finish = resolve;
      }),
  );
  const pending = loadPluginSurfaces({
    plugins: [plugin],
    probe: async () => 200,
    importModule: async () => ({ owner, activateUi, styles: ['slow.css'] }),
    loadStyle,
  });
  await vi.waitFor(() => expect(loadStyle).toHaveBeenCalledOnce());
  disposePluginSurface(owner);
  let outcome: boolean | undefined;
  void pending.then((result) => {
    outcome = result[0]?.loaded;
  });
  await vi.waitFor(() => expect(outcome).toBe(false));
  finish(dispose);
  await vi.waitFor(() => expect(dispose).toHaveBeenCalledOnce());
  expect(activateUi).not.toHaveBeenCalled();
});
it('结果观察者异常不阻断后续插件装载', async () => {
  const second = { ...plugin, id: 'surface-next' };
  const activateUi = vi.fn();
  try {
    const outcomes = await loadPluginSurfaces({
      plugins: [plugin, second],
      probe: async () => 200,
      importModule: async () => ({ activateUi }),
      onOutcome() {
        throw new Error('observer');
      },
    });
    expect(outcomes.map((one) => one.loaded)).toEqual([true, true]);
  } finally {
    disposePluginSurface(second.id);
  }
});

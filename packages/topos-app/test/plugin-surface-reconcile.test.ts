import { expect, it, vi } from 'vitest';
import { loadPluginSurfaces, disposePluginSurface } from '@/plugin-surface.js';
import { appUiModuleHost } from '@/ui-extensions.js';
it('新一轮全量清单撤销后，旧批次不能继续启动尚未加载的插件', async () => {
  const ids = ['old-first', 'old-second'];
  const plugins = ids.map((id) => ({ id, state: 'trusted' as const, loaded: true }));
  let finish!: (value: unknown) => void;
  const importer = vi.fn(
    () =>
      new Promise<unknown>((resolve) => {
        finish = resolve;
      }),
  );
  try {
    const pending = loadPluginSurfaces({ plugins, probe: async () => 200, importModule: importer });
    await vi.waitFor(() => expect(importer).toHaveBeenCalledTimes(1));
    await loadPluginSurfaces({ plugins: [] });
    finish({ activateUi: () => undefined });
    await pending;
    expect(importer).toHaveBeenCalledTimes(1);
    expect(appUiModuleHost.module(ids[1]!)).toBeUndefined();
  } finally {
    for (const id of ids) {
      disposePluginSurface(id);
    }
  }
});

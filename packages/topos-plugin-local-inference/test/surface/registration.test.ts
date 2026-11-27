import { readFile } from 'node:fs/promises';
import { expect, it, vi } from 'vitest';
import type { PluginRegistrar } from '@topos/plugin-node-api';
import plugin from '@/plugin.js';
it('清单设置贡献与真实组合根注册一致，入口导出可供宿主装载', async () => {
  const manifest = JSON.parse(
    await readFile(new URL('../../package.json', import.meta.url), 'utf8'),
  );
  const declared = manifest.toposPlugin.declares.surfaces[0];
  const register = vi.fn();
  await plugin.activate({ register } as unknown as PluginRegistrar);
  expect(register).toHaveBeenCalledWith(
    'surface',
    declared.id,
    expect.objectContaining({
      entry: declared.entry,
      export: 'mountPluginSurface',
      definition: expect.objectContaining({
        id: declared.id,
        slot: declared.slot,
        layout: declared.layout,
      }),
    }),
  );
});

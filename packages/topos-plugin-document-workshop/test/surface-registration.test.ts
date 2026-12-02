import { readFile } from 'node:fs/promises';
import { expect, it } from 'vitest';
import type { PluginRegistrar } from '@topos/plugin-node-api';
import plugin from '@/plugin.js';
it('清单中的真实界面全部注册到宿主嵌入入口', async () => {
  const manifest = JSON.parse(
    await readFile(new URL('../package.json', import.meta.url), 'utf8'),
  ) as { toposPlugin: { declares: { surfaces: { id: string; entry: string }[] } } };
  const registered = new Map<string, { entry: string; export: string }>();
  await plugin.activate({
    register(kind: string, id: string, contribution: unknown) {
      if (kind === 'surface') {
        registered.set(id, contribution as { entry: string; export: string });
      }
    },
  } as PluginRegistrar);
  expect([...registered.keys()].sort()).toEqual(
    manifest.toposPlugin.declares.surfaces.map((one) => one.id).sort(),
  );
  for (const surface of manifest.toposPlugin.declares.surfaces) {
    expect(registered.get(surface.id)).toMatchObject({
      entry: surface.entry,
      export: 'mountPluginSurface',
    });
  }
});

import { readFile } from 'node:fs/promises';
import { expect, it } from 'vitest';
import type { PluginRegistrar } from '@topos/plugin-node-api';
import plugin from '@/plugin.js';
it('真实模块入口注册清单中的全部控制方法', async () => {
  const manifest = JSON.parse(
    await readFile(new URL('../package.json', import.meta.url), 'utf8'),
  ) as { toposPlugin: { declares: { controls: string[] } } };
  const controls = new Map<string, unknown>();
  const registrar = {
    register(kind: string, key: string, value: unknown) {
      if (kind === 'control') {
        controls.set(key, value);
      }
    },
  } as PluginRegistrar;
  await plugin.activate(registrar);
  expect([...controls.keys()].sort()).toEqual([...manifest.toposPlugin.declares.controls].sort());
  expect(
    [...controls.values()].every(
      (control) => typeof (control as { handle?: unknown }).handle === 'function',
    ),
  ).toBe(true);
});

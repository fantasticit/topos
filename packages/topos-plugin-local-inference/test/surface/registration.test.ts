import { readFile } from 'node:fs/promises';
import { expect, it, vi } from 'vitest';
import type { PluginRegistrar } from '@topos/plugin-node-api';
import plugin from '@/plugin.js';
it('供应商贡献的全部操作从真实组合根注册，不再注册独立设置区', async () => {
  const manifest = JSON.parse(
    await readFile(new URL('../../package.json', import.meta.url), 'utf8'),
  );
  const register = vi.fn();
  await plugin.activate({ register } as unknown as PluginRegistrar);
  expect(register.mock.calls.filter(([kind]) => kind === 'surface')).toHaveLength(0);
  for (const method of manifest.toposPlugin.declares.controls) {
    expect(register).toHaveBeenCalledWith(
      'control',
      method,
      expect.objectContaining({ methods: expect.arrayContaining([method]) }),
    );
  }
});

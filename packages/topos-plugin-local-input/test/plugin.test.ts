import { readFile } from 'node:fs/promises';
import { expect, it, vi } from 'vitest';
import type { PluginRegistrar, PluginControlContext } from '@topos/plugin-node-api';
import plugin from '@/plugin.js';
it('激活设置与工作面贡献，原生端口缺席仍通过真实控制面返回不可用', async () => {
  const register = vi.fn();
  await plugin.activate({ register } as unknown as PluginRegistrar);
  const manifest = JSON.parse(await readFile('package.json', 'utf8'));
  expect(register.mock.calls.filter(([kind]) => kind === 'surface').map((one) => one[1])).toEqual(
    manifest.toposPlugin.declares.surfaces.map((one: { id: string }) => one.id),
  );
  const control = register.mock.calls.find(
    ([kind, id]) => kind === 'control' && id === 'local-input.readiness',
  )?.[2] as {
    handle(
      context: PluginControlContext,
      method: string,
      params: Record<string, unknown>,
    ): Promise<unknown>;
  };
  expect(await control.handle({ home: '/tmp' }, 'local-input.readiness', {})).toMatchObject({
    ready: false,
  });
});

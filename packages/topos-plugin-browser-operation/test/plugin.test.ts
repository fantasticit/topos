import { readFile } from 'node:fs/promises';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, it, vi } from 'vitest';
import { createProcessContext } from '@topos/core';
import type { PluginRegistrar, PluginControlContext } from '@topos/plugin-node-api';
import plugin from '@/plugin.js';
it('激活的控制面真实保存本机配置，界面贡献与清单一致且用户隔离', async () => {
  const register = vi.fn();
  await plugin.activate({ register } as unknown as PluginRegistrar);
  const manifest = JSON.parse(await readFile('package.json', 'utf8'));
  expect(register.mock.calls.filter(([kind]) => kind === 'surface').map((one) => one[1])).toEqual(
    manifest.toposPlugin.declares.surfaces.map((one: { id: string }) => one.id),
  );
  const control = register.mock.calls.find(
    ([kind, id]) => kind === 'control' && id === 'browser-operation.settings.read',
  )?.[2] as {
    handle(
      context: PluginControlContext,
      method: string,
      params: Record<string, unknown>,
    ): Promise<unknown>;
  };
  const home = await mkdtemp(path.join(os.tmpdir(), 'browser-settings-'));
  const runtime = createProcessContext({ home, homedir: home });
  const context = { home, runtime, userId: 'first' } as PluginControlContext;
  try {
    expect(await control.handle(context, 'browser-operation.settings.read', {})).toEqual({
      revision: 0,
      executable: '',
    });
    expect(
      await control.handle(context, 'browser-operation.settings.save', {
        expectedRevision: 0,
        executable: '/opt/chromium',
      }),
    ).toEqual({ revision: 1, executable: '/opt/chromium' });
    expect(await control.handle(context, 'browser-operation.settings.read', {})).toEqual({
      revision: 1,
      executable: '/opt/chromium',
    });
    expect(
      await control.handle({ ...context, userId: 'second' }, 'browser-operation.settings.read', {}),
    ).toEqual({ revision: 0, executable: '' });
  } finally {
    await runtime.dispose();
    await rm(home, { recursive: true, force: true });
  }
});

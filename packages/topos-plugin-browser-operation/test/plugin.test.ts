import { readFile } from 'node:fs/promises';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, it, vi } from 'vitest';
import { createProcessContext } from '@topos/core';
import type { PluginRegistrar, PluginControlContext } from '@topos/plugin-node-api';
import { pluginReadinessOf } from '@topos/plugin-contract';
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
  /*
   * 一个立即退出的可执行文件：定位认它可执行，真实的无界面启动检测连不上管道，判为无法启动。
   * 这条走的是真实 spawn 与真实存储，不依赖本机装没装浏览器。
   */
  const fake = path.join(home, 'fake-browser');
  await writeFile(fake, '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  try {
    expect(await control.handle(context, 'browser-operation.settings.read', {})).toMatchObject({
      revision: 0,
      executable: '',
    });
    expect(
      await control.handle(context, 'browser-operation.settings.save', {
        expectedRevision: 0,
        executable: path.join(home, 'missing'),
      }),
    ).toMatchObject({ revision: 0, executable: '', rejected: 'not-executable' });
    expect(
      await control.handle(context, 'browser-operation.settings.save', {
        expectedRevision: 0,
        executable: fake,
      }),
    ).toMatchObject({
      revision: 1,
      executable: fake,
      status: { available: false, reason: 'cannot-run' },
    });
    const readiness = await control.handle(
      context,
      manifest.toposPlugin.declares.readiness.status,
      {},
    );
    expect(pluginReadinessOf(readiness)).toMatchObject({ ready: false });
    expect(
      await control.handle({ ...context, userId: 'second' }, 'browser-operation.settings.read', {}),
    ).toMatchObject({ revision: 0, executable: '' });
    expect(
      register.mock.calls
        .filter(([kind]) => kind === 'control')
        .map((one) => one[1])
        .sort(),
    ).toEqual([...manifest.toposPlugin.declares.controls].sort());
  } finally {
    await runtime.dispose();
    await rm(home, { recursive: true, force: true });
  }
});

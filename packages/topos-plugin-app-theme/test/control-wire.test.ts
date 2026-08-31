import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  activateKernelPluginDefinition,
  createKernelPluginRegistry,
  createProcessContext,
} from '@topos/core';
import { afterEach, expect, it } from 'vitest';
import { APP_THEME_BUILTIN_PLUGIN } from '@/builtin-plugin';
import { runAppThemeControl } from '@/control';
import { themesRoot } from '@/store';

const homes: string[] = [];
afterEach(async () => {
  await Promise.all(homes.splice(0).map((home) => rm(home, { recursive: true, force: true })));
});
async function fixture() {
  const home = await mkdtemp(path.join(os.tmpdir(), 'theme-control-wire-'));
  homes.push(home);
  const process = createProcessContext({ home });
  const registry = createKernelPluginRegistry();
  await activateKernelPluginDefinition(registry, APP_THEME_BUILTIN_PLUGIN);
  const context = { process, adapters: {} };
  const call = (name: string, params: Record<string, unknown> = {}) => {
    const method = registry.controlMethods.find((one) => one.contribution.name === name);
    if (!method) {
      throw new Error('缺少主题控制贡献');
    }
    return method.contribution.run(context, params);
  };
  return { home, process, registry, context, call };
}
const skin = {
  id: 'custom-theme',
  name: '自定义主题',
  appearance: 'dark',
  colors: { accent: '#123456', secondary: '#456789', surface: '#000000', text: '#FFFFFF' },
};

it('真实definition控制贡献保存、列举、删除主题，目录内容与排版扩展共同往返', async () => {
  const { call, home, registry, process } = await fixture();
  try {
    expect(await call('skin-list')).toEqual([]);
    await call('skin-save', {
      ...skin,
      hero: 'data:image/png;base64,aA==',
      fonts: { sans: 'serif' },
      typeScale: 1.1,
    });
    const file = path.join(themesRoot(home), skin.id, 'theme.json');
    const stored = JSON.parse(await readFile(file, 'utf8'));
    expect(stored).toMatchObject({
      id: skin.id,
      hero: 'hero.png',
      fonts: { sans: 'serif' },
      typeScale: 1.1,
    });
    expect(await call('skin-list')).toEqual([
      expect.objectContaining({ id: skin.id, appearance: 'dark' }),
    ]);
    await call('skin-save', { ...skin, appearance: 'light', hero: null });
    expect(await call('skin-list')).toEqual([
      expect.objectContaining({ hero: null, appearance: 'light' }),
    ]);
    await call('skin-save', skin);
    await call('skin-remove', { id: skin.id });
    expect(await call('skin-list')).toEqual([]);
    await expect(readFile(file)).rejects.toMatchObject({ code: 'ENOENT' });
  } finally {
    registry.dispose();
    process.dispose();
  }
});

it.each([
  { colors: null },
  { colors: [] },
  { id: '' },
  { name: ' ' },
  { hero: 5 },
  { colors: { ...skin.colors, accent: 3 } },
])('拒绝不合法控制参数 %j 且不产生半成品主题', async (patch) => {
  const { call, registry, process } = await fixture();
  try {
    await expect(
      Promise.resolve().then(() => call('skin-save', { ...skin, ...patch })),
    ).rejects.toMatchObject({ code: 'INVALID_PARAMS', rpcCode: -32602 });
    expect(await call('skin-list')).toEqual([]);
  } finally {
    registry.dispose();
    process.dispose();
  }
});

it('外观控制面拒绝缺失服务与未知操作，过滤坏旧值并保留有效更新', async () => {
  const { context, registry, process } = await fixture();
  try {
    expect(() => runAppThemeControl(context, 'missing', {})).toThrow();
    await expect(runAppThemeControl(context, 'appearance-read', {})).rejects.toMatchObject({
      code: 'PLUGIN_ADAPTER_MISSING',
    });
    let appearance: unknown = null;
    const configured = {
      ...context,
      adapters: {
        host: {
          configuration: async () => ({ appearance }),
          updateConfiguration: async (_namespace: string, patch: Record<string, unknown>) => {
            appearance = patch.appearance;
          },
        },
      },
    };
    expect(await runAppThemeControl(configured, 'appearance-read', {})).toEqual({});
    expect(
      await runAppThemeControl(configured, 'appearance-write', {
        scheme: 'light',
        font: 'serif',
        skinId: 'native',
        typeSize: 18,
      }),
    ).toEqual({ scheme: 'light', font: 'serif', skinId: 'native', typeSize: 18 });
    expect(
      await runAppThemeControl(configured, 'appearance-write', {
        scheme: 'invalid',
        typeSize: NaN,
      }),
    ).toEqual(appearance);
    await expect(
      runAppThemeControl(configured, 'appearance-write', { font: ' ' }),
    ).rejects.toMatchObject({ code: 'INVALID_PARAMS' });
    appearance = { scheme: 'invalid', typeSize: Infinity };
    expect(await runAppThemeControl(configured, 'appearance-read', {})).toEqual({});
  } finally {
    registry.dispose();
    process.dispose();
  }
});

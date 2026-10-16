import { readFileSync } from 'node:fs';
import path from 'node:path';

import type { PluginRegistrar } from '@topos/plugin-node-api';
import { describe, expect, it, vi } from 'vitest';

import plugin from '@/plugin.js';

describe('轨迹插件入口', () => {
  it('只注册自己的会话观察面，入口与 manifest 声明一致', async () => {
    const manifest = JSON.parse(readFileSync(path.join(process.cwd(), 'package.json'), 'utf8')) as {
      toposPlugin: { declares: { surfaces: { id: string; entry: string }[] } };
    };
    const declared = manifest.toposPlugin.declares.surfaces.find((one) => one.id === 'trajectory');
    const register = vi.fn();
    await plugin.activate({ register } as unknown as PluginRegistrar);

    expect(register).toHaveBeenCalledWith(
      'surface',
      'trajectory',
      expect.objectContaining({ entry: declared?.entry, export: 'mountPluginSurface' }),
    );
  });
});

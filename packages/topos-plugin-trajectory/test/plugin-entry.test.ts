import type { PluginRegistrar } from '@topos/plugin-node-api';
import { describe, expect, it, vi } from 'vitest';

import plugin from '@/plugin.js';

describe('轨迹插件入口', () => {
  it('只注册自己的会话观察面', async () => {
    const register = vi.fn();
    await plugin.activate({ register } as unknown as PluginRegistrar);

    expect(register).toHaveBeenCalledWith(
      'surface',
      'trajectory',
      expect.objectContaining({
        entry: './surface/standalone.js',
        export: 'mountTrajectorySurface',
      }),
    );
  });
});

import type { PluginRegistrar } from '@topos/plugin-node-api';
import { describe, expect, it, vi } from 'vitest';

import { APP_THEME_TOOL_NAMES } from '@/config.js';
import { APP_THEME_CONTROL_METHODS, APP_THEME_PACKS_CATALOG } from '@/control.js';
import plugin from '@/plugin.js';

describe('应用主题插件入口', () => {
  it('注册全部主题工具工厂', async () => {
    const register = vi.fn();
    await plugin.activate({ register } as unknown as PluginRegistrar);
    expect(register.mock.calls.map((call) => call.slice(0, 2))).toEqual([
      ...APP_THEME_TOOL_NAMES.map((id) => ['tool', id]),
      ...APP_THEME_CONTROL_METHODS.map((id) => ['control', id]),
      ['catalog', APP_THEME_PACKS_CATALOG],
      ['catalog', 'background-media'],
      ['surface', 'appearance-settings'],
      ['background-service', 'theme-directory-watch'],
    ]);
    expect(register).toHaveBeenCalledWith(
      'surface',
      'appearance-settings',
      expect.objectContaining({
        entry: 'dist/surface-app/embedded.js',
        export: 'mountPluginSurface',
      }),
    );
  });
});

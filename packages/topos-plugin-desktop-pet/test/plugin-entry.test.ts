import type { PluginRegistrar } from '@topos/plugin-node-api';
import { describe, expect, it, vi } from 'vitest';

import plugin from '@/plugin.js';
import { DESKTOP_PET_INSTALL_TOOL_NAME } from '@/tool.js';

describe('桌面宠物插件入口', () => {
  it('注册宠物安装工具', async () => {
    const register = vi.fn();
    await plugin.activate({ register } as unknown as PluginRegistrar);
    expect(register.mock.calls.map((call) => call.slice(0, 2))).toEqual([
      ['control', 'desktop-pet.preferences.read'],
      ['control', 'desktop-pet.preferences.write'],
      ['control', 'desktop-pet.pets.list'],
      ['run', 'desktop-pet.runtime'],
      ['tool', DESKTOP_PET_INSTALL_TOOL_NAME],
      ['surface', 'desktop-pet-settings'],
      ['surface', 'desktop-pet-composer'],
    ]);
  });
});

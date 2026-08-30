import { describe, expect, it } from 'vitest';
import { enabledPluginCapabilities } from '@/commands/plugin-capabilities';

describe('插件能力环境开关', () => {
  it('不依赖目录顺序，循环依赖与未知依赖均不激活', () => {
    const capabilities = [
      { pluginId: 'child', contribution: { id: 'child', requires: ['base'] } },
      { pluginId: 'base', contribution: { id: 'base', requires: [] } },
      { pluginId: 'a', contribution: { id: 'a', requires: ['b'] } },
      { pluginId: 'b', contribution: { id: 'b', requires: ['a'] } },
      { pluginId: 'missing', contribution: { id: 'missing', requires: ['absent'] } },
    ];
    expect([...enabledPluginCapabilities(capabilities, {})]).toEqual(['base', 'child']);
  });
  it('只解释插件声明的环境键，禁用依赖会传递，未声明键不猜测', () => {
    const capabilities = [
      {
        pluginId: 'fixture.base',
        contribution: { id: 'base', envKey: 'FIXTURE_BASE', requires: [] },
      },
      { pluginId: 'fixture.child', contribution: { id: 'child', requires: ['base'] } },
      { pluginId: 'fixture.free', contribution: { id: 'free', requires: [] } },
    ];
    expect([
      ...enabledPluginCapabilities(capabilities, { FIXTURE_BASE: 'off', TOPOS_FREE: '0' }),
    ]).toEqual(['free']);
  });
});

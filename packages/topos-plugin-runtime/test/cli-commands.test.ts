import type { PluginCliCommandContribution, PluginIdentity } from '@topos/plugin-node-api';
import { describe, expect, it } from 'vitest';

import { createPluginContributionRegistry, materializePluginCliCommands } from '@/index.js';

const first: PluginIdentity = { id: '@fixture/first', version: '1.0.0', generation: 1 };
const second: PluginIdentity = { id: '@fixture/second', version: '1.0.0', generation: 1 };
const command: PluginCliCommandContribution = { execute: () => 0 };

describe('插件 CLI 命令物化', () => {
  it('空目录不产生任何命令', () => {
    expect([...materializePluginCliCommands(undefined)]).toEqual([]);
  });

  it('按稳定命令名取得已激活插件的处理器', () => {
    const registry = createPluginContributionRegistry();
    registry.register(first, 'cli-command', 'example', command);

    expect(materializePluginCliCommands(registry).get('example')).toBe(command);
  });

  it('两个插件抢同一个顶层命令时拒绝物化', () => {
    const registry = createPluginContributionRegistry();
    registry.register(first, 'cli-command', 'example', command);
    registry.register(second, 'cli-command', 'example', command);

    expect(() => materializePluginCliCommands(registry)).toThrowError(/example/u);
  });

  it('处理器形状错误时拒绝执行', () => {
    const registry = createPluginContributionRegistry();
    registry.register(first, 'cli-command', 'example', {});

    expect(() => materializePluginCliCommands(registry)).toThrowError(/execute/u);
  });
});

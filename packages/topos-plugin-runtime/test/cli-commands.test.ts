import type { PluginCliCommandContribution, PluginIdentity } from '@topos/plugin-node-api';
import { describe, expect, it } from 'vitest';

import {
  createPluginContributionRegistry,
  materializePluginCliCommandListings,
  materializePluginCliCommands,
} from '@/index.js';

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

    expect(
      materializePluginCliCommands(registry)
        .get('example')
        ?.execute({} as never),
    ).toBe(0);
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

  it('帮助只列出清单声明且已实际注册的命令', async () => {
    const registry = createPluginContributionRegistry();
    registry.beginActivation(first, {
      id: first.id,
      version: first.version,
      protocol: { major: 1, minor: 1 },
      runtime: { entry: 'dist/plugin.js' },
      capability: {
        key: 'fixture',
        title: '夹具',
        description: '验证命令帮助。',
        defaultEnabled: true,
        activation: 'next-run',
        dependencies: [],
        requires: [],
        modelSlots: [],
      },
      declares: {
        tools: [],
        prompts: [],
        controls: [],
        surfaces: [],
        appActions: [],
        cliCommands: [
          { id: 'registered', title: '已注册', description: '实际可执行。' },
          { id: 'missing', title: '未注册', description: '不能执行。' },
        ],
        events: [],
        interceptors: [],
        backgroundServices: [],
        providedSlots: [],
        consumedSlots: [],
      },
    });
    registry.register(first, 'cli-command', 'registered', command);
    await registry.completeActivation(first);

    expect(materializePluginCliCommandListings(registry)).toEqual([
      { id: 'registered', title: '已注册', description: '实际可执行。' },
    ]);
  });
});

import { describe, expect, it } from 'vitest';

import type { Tool } from '@topos/core';
import { toolExtensionContribution } from '@topos/plugin-node-api';
import { createPluginContributionRegistry } from '@topos/plugin-runtime';

import { captureCliPluginGeneration } from '@/commands/plugin-generation.js';

const plugin = { id: '@fixture/cli-generation', version: '1.0.0', generation: 1 } as const;

function fixtureTool(name: string): Tool {
  return {
    name,
    description: name,
    inputSchema: {} as Tool['inputSchema'],
    execute: async () => ({ ok: true }) as never,
  };
}

describe('CLI 统一插件 generation', () => {
  it('一次捕获同时固定 prompt/command/expert/event/execution 各消费面', async () => {
    const registry = createPluginContributionRegistry();
    registry.register(plugin, 'prompt', 'prompt', { dir: '/fixture/prompt' });
    registry.register(plugin, 'cli-command', 'command', { execute: () => 0 });
    registry.register(plugin, 'app-action', 'action', { commands: [{ name: 'action' }] });
    registry.register(plugin, 'expert', 'expert', {
      list: async () => ['fixture'],
      load: async () => 'fixture body',
    });
    registry.register(
      plugin,
      'event',
      'fixture.event',
      { project: () => undefined },
      { id: 'fixture.event' },
    );
    registry.register(
      plugin,
      'tool',
      'fixture.tool',
      toolExtensionContribution(() => [fixtureTool('fixture.tool')]),
      { id: 'fixture.tool' },
    );

    const generation = captureCliPluginGeneration(registry);
    registry.register(plugin, 'prompt', 'late', { dir: '/fixture/late' });

    expect(generation.promptCommands.prompts.dirs.map(({ dir }) => dir)).toEqual([
      '/fixture/prompt',
    ]);
    expect([...generation.promptCommands.cli.commands.keys()]).toEqual(['command']);
    expect(generation.promptCommands.appCommandSources).toEqual([
      { pluginId: plugin.id, commands: [{ name: 'action' }] },
    ]);
    await expect(generation.experts.experts.list()).resolves.toEqual(['fixture']);
    expect(generation.events.events.map(({ id }) => id)).toEqual(['fixture.event']);
    expect(
      generation
        .execution()
        .toolExtensions[0]?.({} as never)
        .map(({ name }) => name),
    ).toEqual(['fixture.tool']);
    expect(() => generation.assertCurrent()).toThrowError(
      expect.objectContaining({ code: 'PLUGIN_CONTRIBUTION_GENERATION_DRIFT' }),
    );
  });

  it('空 generation 是所有消费面的真空闭集', async () => {
    const generation = captureCliPluginGeneration(undefined);

    expect(generation.promptCommands.prompts.dirs).toEqual([]);
    expect([...generation.promptCommands.cli.commands]).toEqual([]);
    await expect(generation.experts.experts.list()).resolves.toEqual([]);
    expect(generation.events.events).toEqual([]);
    expect(generation.events.interceptors).toEqual([]);
    expect(generation.execution().toolExtensions).toEqual([]);
    expect(() => generation.assertCurrent()).not.toThrow();
  });
});

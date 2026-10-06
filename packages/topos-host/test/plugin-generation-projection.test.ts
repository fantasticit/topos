import type { Tool } from '@topos/core';
import { runContribution, toolExtensionContribution } from '@topos/plugin-node-api';
import {
  capturePluginContributionGenerationSnapshot,
  createPluginContributionRegistry,
} from '@topos/plugin-runtime';
import { describe, expect, it } from 'vitest';

import { materializeHostPluginGeneration } from '@/plugin-generation-projection.js';

const plugin = { id: '@fixture/all', version: '1.0.0', generation: 1 } as const;

function fixtureTool(name: string): Tool {
  return {
    name,
    description: name,
    inputSchema: {} as Tool['inputSchema'],
    execute: async () => ({ ok: true }) as never,
  };
}

describe('Host 插件 generation 聚合入口', () => {
  it('空 snapshot 将全部消费面投影成真空闭集', async () => {
    const projection = materializeHostPluginGeneration(
      capturePluginContributionGenerationSnapshot(undefined),
    );

    expect(projection.promptCommands.prompts.dirs).toEqual([]);
    expect([...projection.promptCommands.cli.commands]).toEqual([]);
    await expect(projection.experts.experts.list()).resolves.toEqual([]);
    expect(projection.events.events).toEqual([]);
    expect(projection.events.interceptors).toEqual([]);
    expect(projection.execution.toolExtensions).toEqual([]);
    await expect(projection.execution.transformInput({} as never, 'source')).resolves.toBe(
      'source',
    );
  });

  it('一次 snapshot 聚合 prompt/command/expert/event/tool/run/input 各执行面', async () => {
    const registry = createPluginContributionRegistry();
    registry.register(plugin, 'prompt', 'prompt', { dir: '/fixture/prompts' });
    registry.register(plugin, 'cli-command', 'command', { execute: () => 0 });
    registry.register(plugin, 'expert', 'experts', {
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
    registry.register(
      plugin,
      'run',
      'fixture.run',
      runContribution({ materialize: () => ({ extensions: { fixture: true } }) }),
    );
    registry.register(plugin, 'input-transform', 'fixture.input', {
      order: 100,
      transform: async (_context: unknown, text: string) => `${text}-fixture`,
    });
    const snapshot = capturePluginContributionGenerationSnapshot(registry);
    const projection = materializeHostPluginGeneration(snapshot);

    registry.register(plugin, 'prompt', 'late', { dir: '/fixture/late' });
    expect(projection.promptCommands.prompts.dirs).toEqual([
      { dir: '/fixture/prompts', origin: { kind: 'plugin', plugin: plugin.id } },
    ]);
    expect([...projection.promptCommands.cli.commands.keys()]).toEqual(['command']);
    await expect(projection.experts.experts.list()).resolves.toEqual(['fixture']);
    expect(projection.events.events.map(({ id }) => id)).toEqual(['fixture.event']);
    expect(projection.execution.toolExtensions[0]?.({} as never).map(({ name }) => name)).toEqual([
      'fixture.tool',
    ]);
    await expect(projection.execution.materializeRun({} as never)).resolves.toMatchObject({
      extensions: { fixture: true },
    });
    await expect(projection.execution.transformInput({} as never, 'source')).resolves.toBe(
      'source-fixture',
    );
    expect(() => projection.assertCurrent()).toThrowError(
      expect.objectContaining({ code: 'PLUGIN_CONTRIBUTION_GENERATION_DRIFT' }),
    );
  });
});

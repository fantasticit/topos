import { pluginPromptFlag } from '@topos/core';
import type { PluginIdentity } from '@topos/plugin-node-api';
import { describe, expect, it, vi } from 'vitest';

import {
  capturePluginContributionGenerationSnapshot,
  createPluginContributionRegistry,
  materializePluginPromptCommandGeneration,
} from '@/index.js';

const first: PluginIdentity = { id: '@fixture/first', version: '1.0.0', generation: 1 };
const second: PluginIdentity = { id: '@fixture/second', version: '1.0.0', generation: 1 };

function manifestOf(
  plugin: PluginIdentity,
  cliCommands: readonly {
    readonly id: string;
    readonly title: string;
    readonly description: string;
  }[] = [],
) {
  return {
    id: plugin.id,
    version: plugin.version,
    protocol: { major: 1 as const, minor: 1 },
    runtime: { entry: 'dist/plugin.js' },
    capability: {
      key: plugin.id,
      title: plugin.id,
      description: plugin.id,
      defaultEnabled: true,
      activation: 'next-run' as const,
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
      cliCommands,
      events: [],
      interceptors: [],
      backgroundServices: [],
      providedSlots: [],
      consumedSlots: [],
    },
  };
}

describe('提示词与命令 generation 投影', () => {
  it('空 generation snapshot 返回真正的空闭集', async () => {
    const projection = materializePluginPromptCommandGeneration(
      capturePluginContributionGenerationSnapshot(undefined),
    );

    expect(projection.prompts).toMatchObject({ dirs: [], flags: {}, owners: new Map() });
    await expect(projection.prompts.resolveVars({} as never)).resolves.toEqual({});
    expect([...projection.cli.commands]).toEqual([]);
    expect(projection.cli.listings).toEqual([]);
    expect(projection.appCommandSources).toEqual([]);
    await expect(projection.workspaceCommandReservations({} as never)).resolves.toEqual([]);
    await expect(
      projection.processCommandReservations({ home: '/users/fixture' }),
    ).resolves.toEqual([]);
  });

  it('从一次 snapshot 同代投影提示词目录、标志、CLI 与 App 命令来源', async () => {
    const registry = createPluginContributionRegistry();
    const execute = vi.fn(() => 7);
    registry.beginActivation(
      first,
      manifestOf(first, [{ id: 'first', title: 'First', description: 'First command.' }]),
    );
    registry.register(first, 'prompt', 'z-last', {
      dir: '/fixture/z',
      flagNames: ['fixture.enabled'],
    });
    registry.register(first, 'prompt', 'a-first', {
      dir: '/fixture/a',
      vars: async ({ workspace }: { workspace: { workspaceId: string } }) => ({
        workspace: workspace.workspaceId,
      }),
    });
    registry.register(first, 'cli-command', 'first', { execute });
    registry.register(first, 'app-action', 'second', { commands: [{ name: 'two' }] });
    registry.register(first, 'app-action', 'first', {
      commands: [{ name: 'one' }],
      reservedCommandNames: async () => ['workspace-command'],
      reservedProcessCommandNames: async () => ['process-command'],
    });
    await registry.completeActivation(first);

    const projection = materializePluginPromptCommandGeneration(
      capturePluginContributionGenerationSnapshot(registry),
    );

    expect(projection.prompts.dirs).toEqual([
      { dir: '/fixture/a', origin: { kind: 'plugin', plugin: first.id } },
      { dir: '/fixture/z', origin: { kind: 'plugin', plugin: first.id } },
    ]);
    expect(projection.prompts.flags).toEqual({
      [pluginPromptFlag(first.id)]: true,
      'fixture.enabled': false,
    });
    expect(projection.prompts.owners).toEqual(
      new Map([
        [pluginPromptFlag(first.id), first.id],
        ['fixture.enabled', first.id],
      ]),
    );
    expect(projection.cli.listings).toEqual([
      { id: 'first', title: 'First', description: 'First command.' },
    ]);
    expect(projection.cli.commands.get('first')?.execute({} as never)).toBe(7);
    expect(execute).toHaveBeenCalledOnce();
    expect(projection.appCommandSources).toEqual([
      { pluginId: first.id, commands: [{ name: 'one' }, { name: 'two' }] },
    ]);
    await expect(
      projection.prompts.resolveVars({ workspaceId: 'workspace-one' } as never),
    ).resolves.toEqual({ workspace: 'workspace-one' });
    await expect(projection.workspaceCommandReservations({} as never)).resolves.toEqual([
      'workspace-command',
    ]);
    await expect(
      projection.processCommandReservations({ home: '/users/fixture' }),
    ).resolves.toEqual(['process-command']);
  });

  it('动态 prompt vars 与命令保留名固定 snapshot，并校验原 record', async () => {
    const registry = createPluginContributionRegistry();
    const vars = vi.fn(async () => ({ current: 'yes' }));
    const reservedCommandNames = vi.fn(async () => ['current']);
    registry.register(first, 'prompt', 'first', { dir: '/fixture', vars });
    const revoke = registry.register(first, 'app-action', 'first', { reservedCommandNames });
    const projection = materializePluginPromptCommandGeneration(
      capturePluginContributionGenerationSnapshot(registry),
    );
    registry.register(first, 'prompt', 'late', {
      dir: '/late',
      vars: async () => ({ late: 'no' }),
    });

    await expect(projection.prompts.resolveVars({} as never)).resolves.toEqual({ current: 'yes' });
    revoke();
    registry.register(first, 'app-action', 'first', {
      reservedCommandNames: async () => ['replacement'],
    });
    await expect(projection.workspaceCommandReservations({} as never)).rejects.toMatchObject({
      code: 'PLUGIN_CONTRIBUTION_GENERATION_DRIFT',
    });
    expect(reservedCommandNames).not.toHaveBeenCalled();
  });

  it('动态 prompt vars 在回调内漂移后优先报告 generation drift', async () => {
    const registry = createPluginContributionRegistry();
    registry.register(first, 'prompt', 'first', {
      dir: '/fixture',
      async vars() {
        void registry.drain(first);
        throw new Error('PLUGIN_INTERNAL_FAILURE');
      },
    });
    const projection = materializePluginPromptCommandGeneration(
      capturePluginContributionGenerationSnapshot(registry),
    );

    await expect(projection.prompts.resolveVars({} as never)).rejects.toMatchObject({
      code: 'PLUGIN_CONTRIBUTION_GENERATION_DRIFT',
    });
  });

  it('CLI 执行前与异步执行后都校验原 owner generation', async () => {
    const registry = createPluginContributionRegistry();
    let finish!: (code: number) => void;
    const execute = vi.fn(() => new Promise<number>((resolve) => (finish = resolve)));
    registry.register(first, 'cli-command', 'first', { execute });
    const before = materializePluginPromptCommandGeneration(
      capturePluginContributionGenerationSnapshot(registry),
    ).cli.commands.get('first');
    await registry.drain(first);

    expect(() => before?.execute({} as never)).toThrowError(
      expect.objectContaining({ code: 'PLUGIN_CONTRIBUTION_GENERATION_DRIFT' }),
    );
    expect(execute).not.toHaveBeenCalled();

    const next = { ...first, generation: 2 };
    registry.register(next, 'cli-command', 'first', { execute });
    const during = materializePluginPromptCommandGeneration(
      capturePluginContributionGenerationSnapshot(registry),
    ).cli.commands.get('first');
    const pending = during?.execute({} as never);
    await registry.drain(next);
    finish(7);
    await expect(pending).rejects.toMatchObject({
      code: 'PLUGIN_CONTRIBUTION_GENERATION_DRIFT',
    });
  });

  it('固定 snapshot 不会混入随后注册的新 generation', async () => {
    const registry = createPluginContributionRegistry();
    registry.register(first, 'prompt', 'old', { dir: '/fixture/old' });
    const snapshot = capturePluginContributionGenerationSnapshot(registry);
    await registry.drain(first);
    const next = { ...first, generation: 2 };
    registry.register(next, 'prompt', 'new', { dir: '/fixture/new' });

    expect(materializePluginPromptCommandGeneration(snapshot).prompts.dirs).toEqual([
      { dir: '/fixture/old', origin: { kind: 'plugin', plugin: first.id } },
    ]);
    expect(
      materializePluginPromptCommandGeneration(
        capturePluginContributionGenerationSnapshot(registry),
      ).prompts.dirs,
    ).toEqual([{ dir: '/fixture/new', origin: { kind: 'plugin', plugin: first.id } }]);
  });

  it('CLI 命令冲突与注册顺序无关并同时点明双方 owner', () => {
    const messages = [
      [first, second],
      [second, first],
    ].map((owners) => {
      const registry = createPluginContributionRegistry();
      for (const owner of owners) {
        registry.register(owner, 'cli-command', 'same', { execute: () => 0 });
      }
      try {
        materializePluginPromptCommandGeneration(
          capturePluginContributionGenerationSnapshot(registry),
        );
        return '';
      } catch (error) {
        return (error as Error).message;
      }
    });

    expect(messages[0]).toBe(messages[1]);
    expect(messages[0]).toContain(first.id);
    expect(messages[0]).toContain(second.id);
  });

  it('提示词标志冲突与注册顺序无关并 fail closed', () => {
    for (const owners of [
      [first, second],
      [second, first],
    ]) {
      const registry = createPluginContributionRegistry();
      for (const owner of owners) {
        registry.register(owner, 'prompt', 'same', {
          dir: `/fixture/${owner.id}`,
          flagNames: ['shared.flag'],
        });
      }

      expect(() =>
        materializePluginPromptCommandGeneration(
          capturePluginContributionGenerationSnapshot(registry),
        ),
      ).toThrowError(
        expect.objectContaining({
          code: 'PLUGIN_PROMPT_FLAG_OWNER_CONFLICT',
          flagName: 'shared.flag',
        }),
      );
    }
  });

  it('App 命令来源按 owner 与贡献 id 排序且不依赖注册顺序', () => {
    const registry = createPluginContributionRegistry();
    registry.register(second, 'app-action', 'z', { commands: [{ name: 'second-z' }] });
    registry.register(first, 'app-action', 'z', { commands: [{ name: 'first-z' }] });
    registry.register(first, 'app-action', 'a', { commands: [{ name: 'first-a' }] });

    expect(
      materializePluginPromptCommandGeneration(
        capturePluginContributionGenerationSnapshot(registry),
      ).appCommandSources,
    ).toEqual([
      { pluginId: first.id, commands: [{ name: 'first-a' }, { name: 'first-z' }] },
      { pluginId: second.id, commands: [{ name: 'second-z' }] },
    ]);
  });
});

import type { Tool, ToolExtension } from '@topos/core';
import {
  runContribution,
  toolExtensionContribution,
  type PluginIdentity,
  type PluginRunAttachmentContext,
  type PluginRunContext,
  type PluginRunPreparationContext,
} from '@topos/plugin-node-api';
import { describe, expect, it, vi } from 'vitest';

import {
  capturePluginContributionGenerationSnapshot,
  createPluginContributionRegistry,
  materializePluginExecutionGeneration,
} from '@/index.js';

const first = { id: '@fixture/first', version: '1.0.0', generation: 1 } as const;
const second = { id: '@fixture/second', version: '1.0.0', generation: 1 } as const;

function manifestOf(plugin: PluginIdentity) {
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
      events: [],
      interceptors: [],
      inputTransforms: [],
      runs: [],
      backgroundServices: [],
      providedSlots: [],
      consumedSlots: [],
    },
  };
}

async function activate(
  registry: ReturnType<typeof createPluginContributionRegistry>,
  plugin: PluginIdentity,
) {
  registry.beginActivation(plugin, manifestOf(plugin));
  await registry.completeActivation(plugin);
}

function fixtureTool(name: string, execute: Tool['execute']): Tool {
  return { name, description: name, inputSchema: {} as Tool['inputSchema'], execute };
}

const runContext = {
  workspace: {},
  model: {},
  policy: {},
  experts: {},
  expertPackages: [],
} as unknown as PluginRunContext;

const attachmentContext = {
  run: {},
  config: {},
  environment: {},
  input: async () => ({ outcome: 'unavailable' }),
  events: { emit() {} },
} as unknown as PluginRunAttachmentContext;

const preparationContext = {
  ...runContext,
  sessionId: 'session-one',
  environment: {},
  input: async () => ({ outcome: 'unavailable' }),
  signal: new AbortController().signal,
} as unknown as PluginRunPreparationContext;

describe('工具与运行执行面 generation 投影', () => {
  it('空 snapshot 是无 fallback 信号的真空闭集', async () => {
    const generation = materializePluginExecutionGeneration(
      capturePluginContributionGenerationSnapshot(undefined),
    );

    expect(generation.toolExtensions).toEqual([]);
    expect(generation.agentExtensions).toEqual([]);
    await expect(generation.materializeRun(runContext)).resolves.toEqual({
      extensions: {},
      promptVars: {},
      promptFlags: {},
      optionalExpertToolNames: [],
    });
    await expect(generation.transformInput({} as never, 'source')).resolves.toBe('source');
    await expect(generation.planRun(preparationContext)).resolves.toMatchObject({
      required: false,
    });
    const active = await generation.activateRun(attachmentContext);
    expect(active.config).toEqual({});
    await active.close();
  });

  it('同一 frozen snapshot 一次物化 tool、run、attachment、preparation 与 input transform', async () => {
    const registry = createPluginContributionRegistry();
    const execute = vi.fn(async () => ({ ok: true }) as never);
    const attach = vi.fn(async () => ({ config: {}, close: vi.fn() }));
    const wait = vi.fn();
    await activate(registry, first);
    registry.register(
      first,
      'tool',
      'fixture.tool',
      toolExtensionContribution(() => [fixtureTool('fixture.tool', execute)]),
      { id: 'fixture.tool' },
    );
    registry.register(
      first,
      'run',
      'fixture.run',
      runContribution({
        materialize: () => ({ extensions: { 'fixture.run': true } }),
        prepare: () => ({ wait }),
        attach,
      }),
    );
    registry.register(first, 'input-transform', 'fixture.input', {
      order: 100,
      transform: async (_context: unknown, text: string) => `${text}-first`,
    });
    const generation = materializePluginExecutionGeneration(
      capturePluginContributionGenerationSnapshot(registry),
    );

    registry.register(first, 'input-transform', 'late.input', {
      order: 200,
      transform: async (_context: unknown, text: string) => `${text}-late`,
    });
    const tool = generation.toolExtensions[0]?.({} as never)[0];
    await expect(tool?.execute({}, {} as never)).resolves.toEqual({ ok: true });
    await expect(generation.materializeRun(runContext)).resolves.toMatchObject({
      extensions: { 'fixture.run': true },
    });
    await expect(generation.transformInput({} as never, 'source')).resolves.toBe('source-first');
    const planned = await generation.planRun(preparationContext);
    await planned.wait();
    expect(wait).toHaveBeenCalledOnce();
    const active = await generation.activateRun(attachmentContext);
    expect(attach).toHaveBeenCalledOnce();
    await active.close();
  });

  it('旧 generation 与同 generation 已替换 record 均在调用前失效', async () => {
    const registry = createPluginContributionRegistry();
    const transform = vi.fn(async (_context: unknown, text: string) => text);
    await activate(registry, first);
    const revoke = registry.register(first, 'input-transform', 'fixture.input', {
      order: 100,
      transform,
    });
    const replaced = materializePluginExecutionGeneration(
      capturePluginContributionGenerationSnapshot(registry),
    );
    revoke();
    registry.register(first, 'input-transform', 'fixture.input', {
      order: 100,
      transform: async (_context: unknown, text: string) => text,
    });

    await expect(replaced.transformInput({} as never, 'source')).rejects.toMatchObject({
      code: 'PLUGIN_CONTRIBUTION_GENERATION_DRIFT',
    });
    expect(transform).not.toHaveBeenCalled();

    const current = materializePluginExecutionGeneration(
      capturePluginContributionGenerationSnapshot(registry),
    );
    await registry.drain(first);
    await expect(current.transformInput({} as never, 'source')).rejects.toMatchObject({
      code: 'PLUGIN_CONTRIBUTION_GENERATION_DRIFT',
    });
  });

  it('generation 失效后 tool factory 与 run materialize 均不进入插件代码', async () => {
    const registry = createPluginContributionRegistry();
    const factory = vi.fn(() => []);
    const materialize = vi.fn(() => ({}));
    await activate(registry, first);
    registry.register(first, 'tool', 'fixture.tool', toolExtensionContribution(factory), {
      id: 'fixture.tool',
    });
    registry.register(first, 'run', 'fixture.run', runContribution({ materialize }));
    const generation = materializePluginExecutionGeneration(
      capturePluginContributionGenerationSnapshot(registry),
    );
    await registry.drain(first);

    expect(() => generation.toolExtensions[0]?.({} as never)).toThrowError(
      expect.objectContaining({ code: 'PLUGIN_CONTRIBUTION_GENERATION_DRIFT' }),
    );
    await expect(generation.materializeRun(runContext)).rejects.toMatchObject({
      code: 'PLUGIN_CONTRIBUTION_GENERATION_DRIFT',
    });
    expect(factory).not.toHaveBeenCalled();
    expect(materialize).not.toHaveBeenCalled();
  });

  it('插件回调内发生 generation 漂移后即使自身抛错也优先报告漂移', async () => {
    const registry = createPluginContributionRegistry();
    await activate(registry, first);
    registry.register(
      first,
      'run',
      'fixture.run',
      runContribution({
        materialize() {
          void registry.drain(first);
          throw new Error('PLUGIN_INTERNAL_FAILURE');
        },
      }),
    );
    const generation = materializePluginExecutionGeneration(
      capturePluginContributionGenerationSnapshot(registry),
    );

    await expect(generation.materializeRun(runContext)).rejects.toMatchObject({
      code: 'PLUGIN_CONTRIBUTION_GENERATION_DRIFT',
    });
  });

  it('tool、run 与 input-transform 跨 owner 冲突均不依赖注册顺序', async () => {
    for (const owners of [
      [first, second],
      [second, first],
    ]) {
      const registry = createPluginContributionRegistry();
      for (const owner of owners) {
        await activate(registry, owner);
        const extension: ToolExtension = () => [];
        registry.register(owner, 'tool', 'same.tool', toolExtensionContribution(extension), {
          id: 'same.tool',
        });
        registry.register(owner, 'run', 'same.run', runContribution({ materialize: () => ({}) }));
        registry.register(owner, 'input-transform', 'same.input', {
          order: 100,
          transform: async (_context: unknown, text: string) => text,
        });
      }

      expect(() =>
        materializePluginExecutionGeneration(capturePluginContributionGenerationSnapshot(registry)),
      ).toThrow(`same.tool：${first.id} 与 ${second.id}`);
    }
  });

  it('run 与 input-transform 冲突各自 fail closed', async () => {
    for (const kind of ['run', 'input-transform'] as const) {
      const registry = createPluginContributionRegistry();
      for (const owner of [second, first]) {
        await activate(registry, owner);
        registry.register(
          owner,
          kind,
          'same',
          kind === 'run'
            ? runContribution({ materialize: () => ({}) })
            : { order: 100, transform: async (_context: unknown, text: string) => text },
        );
      }
      expect(() =>
        materializePluginExecutionGeneration(capturePluginContributionGenerationSnapshot(registry)),
      ).toThrow(`same：${first.id} 与 ${second.id}`);
    }
  });
});

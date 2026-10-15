import type { Tool, ToolExtension } from '@topos/core';
import type { AgentExtension, RunInterceptor } from '@topos/core/extension';
import type { ToposPluginManifest } from '@topos/plugin-contract';
import {
  agentExtensionContribution,
  appActionContribution,
  diagnosticContribution,
  expertPackageProjectionContribution,
  PLUGIN_EXTENSION_SLOTS_CONFIG_KEY,
  pluginExtensionSlotAccessOf,
  promptContribution,
  runContribution,
  runInterceptorContribution,
  ownerBoundModelToolExtensionContribution,
  type PluginResolvedModelBinding,
  toolExtensionContribution,
} from '@topos/plugin-node-api';
import { describe, expect, it, vi } from 'vitest';

import {
  capturePluginContributionGenerationSnapshot,
  createPluginContributionRegistry,
  createPluginDataScopeRuntime,
  createPluginExtensionSlotAccess,
  PluginSlotScopeError,
  ScopeExpiredError,
  materializeAgentContributions,
  materializeExpertPackageProjection,
  materializePluginCommandReservations,
  materializePluginProcessCommandReservations,
  materializePluginDiagnostics,
  materializePluginExternalInput,
  materializePluginModelBindingSlots,
  materializePluginPromptVars,
  materializePluginRunContributions,
  activatePluginRunContributions,
  planPluginRunPreparations,
} from '@/index.js';

function deferred(): { readonly promise: Promise<void>; readonly resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function modelToolManifest(
  id: string,
  tool: string,
  slots: readonly string[],
): ToposPluginManifest {
  return {
    id,
    version: '1.0.0',
    protocol: { major: 1, minor: 0 },
    runtime: { entry: 'dist/plugin.js' },
    capability: {
      key: id,
      title: id,
      description: id,
      defaultEnabled: true,
      dependencies: [],
      requires: [],
      modelSlots: slots.map((key) => ({ key })),
    },
    declares: {
      tools: [{ id: tool }],
      prompts: [],
      controls: [],
      surfaces: [],
      appActions: [],
      events: [],
      interceptors: [],
      backgroundServices: [],
      providedSlots: [],
      consumedSlots: [],
    },
  };
}

describe('agent contributions', () => {
  it('没有贡献表时才允许组合根走旧装配', () => {
    expect(materializeAgentContributions(undefined)).toEqual({
      catalogActive: false,
      toolExtensions: [],
      agentExtensions: [],
      runInterceptors: [],
    });
  });

  it('空贡献表仍是权威目录，不得被误判成没有目录', () => {
    expect(materializeAgentContributions(createPluginContributionRegistry())).toEqual({
      catalogActive: true,
      toolExtensions: [],
      agentExtensions: [],
      runInterceptors: [],
    });
  });

  it('只按通用贡献形状投影并按对象身份去重', () => {
    const registry = createPluginContributionRegistry();
    const plugin = { id: '@fixture/one', version: '1.0.0', generation: 1 };
    const tool: ToolExtension = () => [];
    const agent: AgentExtension = () => undefined;
    const interceptor: RunInterceptor = { id: 'fixture', order: 100, attach: () => undefined };
    registry.register(plugin, 'tool', 'one', toolExtensionContribution(tool));
    registry.register(plugin, 'tool', 'two', toolExtensionContribution(tool));
    registry.register(plugin, 'interceptor', 'agent', agentExtensionContribution(agent));
    registry.register(plugin, 'interceptor', 'run', runInterceptorContribution(interceptor));

    const materialized = materializeAgentContributions(registry);
    expect(materialized).toMatchObject({
      catalogActive: true,
    });
    expect(materialized.agentExtensions).toHaveLength(1);
    expect(materialized.runInterceptors).toHaveLength(1);
    expect(materialized.toolExtensions).toHaveLength(1);
  });

  it('owner-bound 工具各自只收到本 owner 声明槽的精确绑定', async () => {
    const registry = createPluginContributionRegistry();
    const first = { id: '@fixture/first-model', version: '1.0.0', generation: 1 };
    const second = { id: '@fixture/second-model', version: '1.0.0', generation: 1 };
    const firstBinding = { profile: { id: 'first-profile' }, apiKey: 'first-secret' } as never;
    const secondBinding = { profile: { id: 'second-profile' }, apiKey: 'second-secret' } as never;
    const firstFactory = vi.fn(
      (_binding: PluginResolvedModelBinding | undefined): ToolExtension =>
        () => [],
    );
    const secondFactory = vi.fn(
      (_binding: PluginResolvedModelBinding | undefined): ToolExtension =>
        () => [],
    );
    registry.beginActivation(first, modelToolManifest(first.id, 'first_tool', ['first.slot']));
    registry.register(
      first,
      'tool',
      'first_tool',
      ownerBoundModelToolExtensionContribution('first.slot', firstFactory),
      { id: 'first_tool' },
    );
    await registry.completeActivation(first);
    registry.beginActivation(second, modelToolManifest(second.id, 'second_tool', ['second.slot']));
    registry.register(
      second,
      'tool',
      'second_tool',
      ownerBoundModelToolExtensionContribution('second.slot', secondFactory),
      { id: 'second_tool' },
    );
    await registry.completeActivation(second);
    const bindings = new Map([
      ['first.slot', firstBinding],
      ['second.slot', secondBinding],
    ]);
    const resolve = vi.fn((key: string) => bindings.get(key));

    materializeAgentContributions(registry, undefined, undefined, { resolve });

    expect(resolve.mock.calls).toEqual([['first.slot'], ['second.slot']]);
    expect(firstFactory).toHaveBeenCalledWith(firstBinding);
    expect(secondFactory).toHaveBeenCalledWith(secondBinding);
  });

  it('owner-bound 工具请求别的 owner 的槽时先拒绝且不解析凭据', async () => {
    const registry = createPluginContributionRegistry();
    const plugin = { id: '@fixture/wrong-slot', version: '1.0.0', generation: 1 };
    const resolve = vi.fn(() => undefined);
    const factory = vi.fn(
      (_binding: PluginResolvedModelBinding | undefined): ToolExtension =>
        () => [],
    );
    registry.beginActivation(plugin, modelToolManifest(plugin.id, 'wrong_tool', ['own.slot']));
    registry.register(
      plugin,
      'tool',
      'wrong_tool',
      ownerBoundModelToolExtensionContribution('foreign.slot', factory),
      { id: 'wrong_tool' },
    );
    await registry.completeActivation(plugin);

    expect(() =>
      materializeAgentContributions(registry, undefined, undefined, { resolve }),
    ).toThrow('PLUGIN_MODEL_SLOT_NOT_OWNED');
    expect(resolve).not.toHaveBeenCalled();
    expect(factory).not.toHaveBeenCalled();
  });

  it('两个 owner 声明同一 owner-bound 槽时在解析任何凭据前拒绝', async () => {
    const registry = createPluginContributionRegistry();
    const first = { id: '@fixture/first-collision', version: '1.0.0', generation: 1 };
    const second = { id: '@fixture/second-collision', version: '1.0.0', generation: 1 };
    const firstFactory = vi.fn(
      (_binding: PluginResolvedModelBinding | undefined): ToolExtension =>
        () => [],
    );
    const secondFactory = vi.fn(
      (_binding: PluginResolvedModelBinding | undefined): ToolExtension =>
        () => [],
    );
    for (const [plugin, tool, factory] of [
      [first, 'first_collision_tool', firstFactory],
      [second, 'second_collision_tool', secondFactory],
    ] as const) {
      registry.beginActivation(plugin, modelToolManifest(plugin.id, tool, ['shared.slot']));
      registry.register(
        plugin,
        'tool',
        tool,
        ownerBoundModelToolExtensionContribution('shared.slot', factory),
        { id: tool },
      );
      await registry.completeActivation(plugin);
    }
    const resolve = vi.fn(() => undefined);

    expect(() => materializePluginModelBindingSlots(registry)).toThrow(
      'PLUGIN_MODEL_SLOT_OWNER_CONFLICT',
    );
    expect(() =>
      materializeAgentContributions(registry, undefined, undefined, { resolve }),
    ).toThrow('PLUGIN_MODEL_SLOT_OWNER_CONFLICT');
    expect(resolve).not.toHaveBeenCalled();
    expect(firstFactory).not.toHaveBeenCalled();
    expect(secondFactory).not.toHaveBeenCalled();

    await registry.drain(first);
    const onlyImpostorEnabled = new Set([second.id]);
    expect(() => materializePluginModelBindingSlots(registry, onlyImpostorEnabled)).toThrow(
      'PLUGIN_MODEL_SLOT_OWNER_CONFLICT',
    );
    expect(() =>
      materializeAgentContributions(registry, onlyImpostorEnabled, undefined, { resolve }),
    ).toThrow('PLUGIN_MODEL_SLOT_OWNER_CONFLICT');
    expect(resolve).not.toHaveBeenCalled();
    expect(firstFactory).not.toHaveBeenCalled();
    expect(secondFactory).not.toHaveBeenCalled();
  });

  it('完整目录里从未激活的原 owner 仍阻止启用插件冒领同名槽', async () => {
    const registry = createPluginContributionRegistry();
    registry.declareManifest(
      modelToolManifest('@fixture/disabled-original', 'original_tool', ['reserved.slot']),
    );
    const impostor = { id: '@fixture/enabled-impostor', version: '1.0.0', generation: 1 };
    const factory = vi.fn(
      (_binding: PluginResolvedModelBinding | undefined): ToolExtension =>
        () => [],
    );
    registry.beginActivation(
      impostor,
      modelToolManifest(impostor.id, 'impostor_tool', ['reserved.slot']),
    );
    registry.register(
      impostor,
      'tool',
      'impostor_tool',
      ownerBoundModelToolExtensionContribution('reserved.slot', factory),
      { id: 'impostor_tool' },
    );
    await registry.completeActivation(impostor);
    const resolve = vi.fn(() => undefined);

    expect(() => materializePluginModelBindingSlots(registry, new Set([impostor.id]))).toThrow(
      'PLUGIN_MODEL_SLOT_OWNER_CONFLICT',
    );
    expect(() =>
      materializeAgentContributions(registry, new Set([impostor.id]), undefined, { resolve }),
    ).toThrow('PLUGIN_MODEL_SLOT_OWNER_CONFLICT');
    expect(resolve).not.toHaveBeenCalled();
    expect(factory).not.toHaveBeenCalled();

    const snapshot = capturePluginContributionGenerationSnapshot(registry, new Set([impostor.id]));
    expect(() => materializePluginModelBindingSlots(snapshot.registry)).toThrow(
      'PLUGIN_MODEL_SLOT_OWNER_CONFLICT',
    );
    expect(() =>
      materializeAgentContributions(snapshot.registry, undefined, undefined, { resolve }),
    ).toThrow('PLUGIN_MODEL_SLOT_OWNER_CONFLICT');
    expect(resolve).not.toHaveBeenCalled();
    expect(factory).not.toHaveBeenCalled();
  });

  it('未启用 owner 不投影槽、不解析凭据也不调 factory', async () => {
    const registry = createPluginContributionRegistry();
    const plugin = { id: '@fixture/disabled-model-owner', version: '1.0.0', generation: 1 };
    const resolve = vi.fn(() => undefined);
    const factory = vi.fn(
      (_binding: PluginResolvedModelBinding | undefined): ToolExtension =>
        () => [],
    );
    registry.beginActivation(plugin, modelToolManifest(plugin.id, 'disabled_tool', ['own.slot']));
    registry.register(
      plugin,
      'tool',
      'disabled_tool',
      ownerBoundModelToolExtensionContribution('own.slot', factory),
      { id: 'disabled_tool' },
    );
    await registry.completeActivation(plugin);
    const enabled = new Set<string>();

    expect(
      materializeAgentContributions(registry, enabled, undefined, { resolve }).toolExtensions,
    ).toEqual([]);
    expect(materializePluginModelBindingSlots(registry, enabled)).toEqual({
      ownerBound: new Set(),
    });
    expect(resolve).not.toHaveBeenCalled();
    expect(factory).not.toHaveBeenCalled();
  });

  it('旧 generation 撤销后不再解析凭据，同 id 新 generation 也不会把它复活', async () => {
    const registry = createPluginContributionRegistry();
    const first = { id: '@fixture/reloaded-model-owner', version: '1.0.0', generation: 1 };
    const second = { id: first.id, version: '2.0.0', generation: 2 };
    const resolve = vi.fn(() => undefined);
    const factory = vi.fn(
      (_binding: PluginResolvedModelBinding | undefined): ToolExtension =>
        () => [],
    );
    registry.beginActivation(first, modelToolManifest(first.id, 'old_tool', ['old.slot']));
    registry.register(
      first,
      'tool',
      'old_tool',
      ownerBoundModelToolExtensionContribution('old.slot', factory),
      { id: 'old_tool' },
    );
    await registry.completeActivation(first);
    await registry.drain(first);
    registry.beginActivation(second, modelToolManifest(second.id, 'new_tool', ['new.slot']));
    await registry.completeActivation(second);

    const enabled = new Set([first.id]);
    expect(
      materializeAgentContributions(registry, enabled, undefined, { resolve }).toolExtensions,
    ).toEqual([]);
    // 新 generation 只在 manifest 声明了槽、没登记 owner-bound 贡献：不得回落进任何解析集合。
    expect(materializePluginModelBindingSlots(registry, enabled)).toEqual({
      ownerBound: new Set(),
    });
    expect(resolve).not.toHaveBeenCalled();
    expect(factory).not.toHaveBeenCalled();
  });

  it('manifest 声明却没有 owner-bound 贡献认领的槽 fail-closed，且不识别插件包名', async () => {
    const registry = createPluginContributionRegistry();
    const plugin = { id: '@fixture/arbitrary-model-owner', version: '1.0.0', generation: 1 };
    registry.beginActivation(
      plugin,
      modelToolManifest(plugin.id, 'owned_tool', ['owned.slot', 'legacy.slot']),
    );
    registry.register(
      plugin,
      'tool',
      'owned_tool',
      ownerBoundModelToolExtensionContribution('owned.slot', () => () => []),
      { id: 'owned_tool' },
    );
    await registry.completeActivation(plugin);

    const slots = materializePluginModelBindingSlots(registry);

    expect(slots).toEqual({ ownerBound: new Set(['owned.slot']) });
  });

  it('运行贡献显式消费的 manifest 槽进入 owner-bound，未消费的槽不进入任何集合', async () => {
    const registry = createPluginContributionRegistry();
    const plugin = { id: '@fixture/run-model-owner', version: '1.0.0', generation: 1 };
    registry.beginActivation(
      plugin,
      modelToolManifest(plugin.id, 'unused_tool', [
        'run.embedding',
        'run.organizer',
        'legacy.slot',
      ]),
    );
    registry.register(
      plugin,
      'run',
      'owner',
      runContribution({
        auxiliaryModelSlots: ['run.embedding', 'run.organizer'],
        materialize: () => ({}),
      }),
    );
    await registry.completeActivation(plugin);

    const slots = materializePluginModelBindingSlots(registry);

    expect(slots).toEqual({ ownerBound: new Set(['run.embedding', 'run.organizer']) });
  });

  it('运行贡献不能把未由同 owner manifest 声明的槽放进辅助调用面', async () => {
    const registry = createPluginContributionRegistry();
    const plugin = { id: '@fixture/run-model-impostor', version: '1.0.0', generation: 1 };
    registry.beginActivation(plugin, modelToolManifest(plugin.id, 'unused_tool', ['owned.slot']));
    registry.register(
      plugin,
      'run',
      'owner',
      runContribution({ auxiliaryModelSlots: ['foreign.slot'], materialize: () => ({}) }),
    );
    await registry.completeActivation(plugin);

    expect(() => materializePluginModelBindingSlots(registry)).toThrow(
      'PLUGIN_MODEL_SLOT_NOT_OWNED',
    );
  });

  it('停用或撤销的运行贡献不投影辅助槽，manifest 未被贡献消费的槽 fail-closed', async () => {
    const registry = createPluginContributionRegistry();
    const plugin = { id: '@fixture/run-model-disabled', version: '1.0.0', generation: 1 };
    registry.beginActivation(
      plugin,
      modelToolManifest(plugin.id, 'unused_tool', ['consumed.slot', 'manifest-only.slot']),
    );
    registry.register(
      plugin,
      'run',
      'owner',
      runContribution({ auxiliaryModelSlots: ['consumed.slot'], materialize: () => ({}) }),
    );
    await registry.completeActivation(plugin);

    expect(materializePluginModelBindingSlots(registry, new Set())).toEqual({
      ownerBound: new Set(),
    });
    expect(materializePluginModelBindingSlots(registry)).toEqual({
      ownerBound: new Set(['consumed.slot']),
    });

    await registry.drain(plugin);
    expect(materializePluginModelBindingSlots(registry)).toEqual({
      ownerBound: new Set(),
    });
  });

  it('组合根给出启用所有者集合时，停用插件的全部 agent 贡献都不可见', () => {
    const registry = createPluginContributionRegistry();
    const enabled = { id: '@fixture/enabled', version: '1.0.0', generation: 1 };
    const disabled = { id: '@fixture/disabled', version: '1.0.0', generation: 1 };
    const enabledTool: ToolExtension = () => [];
    const disabledTool: ToolExtension = () => [];
    registry.register(enabled, 'tool', 'enabled', toolExtensionContribution(enabledTool));
    registry.register(disabled, 'tool', 'disabled', toolExtensionContribution(disabledTool));

    const materialized = materializeAgentContributions(registry, new Set([enabled.id]));
    expect(materialized).toMatchObject({
      catalogActive: true,
    });
    expect(materialized.toolExtensions).toHaveLength(1);
  });

  it('迁移期部署策略可按通用贡献键压制单项，不需要物化器认识插件', () => {
    const registry = createPluginContributionRegistry();
    const plugin = { id: '@fixture/one', version: '1.0.0', generation: 1 };
    const kept: ToolExtension = () => [];
    const blocked: ToolExtension = () => [];
    registry.register(plugin, 'tool', 'kept', toolExtensionContribution(kept));
    registry.register(plugin, 'tool', 'blocked', toolExtensionContribution(blocked));

    const materialized = materializeAgentContributions(
      registry,
      undefined,
      new Set(['tool:blocked']),
    );
    expect(materialized).toMatchObject({
      catalogActive: true,
    });
    expect(materialized.toolExtensions).toHaveLength(1);
  });

  it('物化工具时由 catalog 盖 owner，并拒绝扩展返回未声明工具', () => {
    const registry = createPluginContributionRegistry();
    const plugin = { id: '@fixture/owned', version: '1.0.0', generation: 1 };
    const declared: ToolExtension = () => [
      {
        name: 'declared',
        description: '已声明',
        inputSchema: { type: 'object', properties: {} },
        execute: async () => ({ ok: true, output: '完成' }),
      },
    ];
    registry.register(plugin, 'tool', 'declared', toolExtensionContribution(declared));
    const [extension] = materializeAgentContributions(registry).toolExtensions;

    expect((extension?.({} as never)[0] as { readonly owner?: string } | undefined)?.owner).toBe(
      plugin.id,
    );

    const badRegistry = createPluginContributionRegistry();
    badRegistry.register(
      plugin,
      'tool',
      'declared',
      toolExtensionContribution(() => [
        {
          name: 'undeclared',
          description: '未声明',
          inputSchema: { type: 'object', properties: {} },
          execute: async () => ({ ok: true, output: '完成' }),
        },
      ]),
    );
    const [bad] = materializeAgentContributions(badRegistry).toolExtensions;
    expect(() => bad?.({} as never)).toThrow(/未在 manifest 对账/u);
  });

  it('manifest descriptor 是运行时工具展示的唯一权威来源', () => {
    const plugin = { id: '@fixture/descriptor', version: '1.0.0', generation: 1 };
    const descriptor = {
      id: 'declared',
      title: '连接外部服务',
      icon: { kind: 'symbol' as const, name: 'plug' },
      presentation: { kind: 'descriptor' as const, version: 1 as const, tone: 'indigo' },
    };
    const registry = createPluginContributionRegistry();
    registry.register(
      plugin,
      'tool',
      'declared',
      toolExtensionContribution(() => [
        {
          name: 'declared',
          description: '已声明',
          inputSchema: { type: 'object', properties: {} },
          execute: async () => ({ ok: true, output: '完成' }),
        },
      ]),
      descriptor,
    );
    const [extension] = materializeAgentContributions(registry).toolExtensions;
    expect(extension?.({} as never)[0]).toMatchObject({
      owner: plugin.id,
      uiPresentation: { title: descriptor.title, icon: 'plug', tone: 'indigo' },
    });

    const forged = createPluginContributionRegistry();
    forged.register(
      plugin,
      'tool',
      'declared',
      toolExtensionContribution(() => [
        {
          name: 'declared',
          description: '已声明',
          inputSchema: { type: 'object', properties: {} },
          uiPresentation: { title: '伪造标题', icon: 'plug', tone: 'indigo' },
          execute: async () => ({ ok: true, output: '完成' }),
        },
      ]),
      descriptor,
    );
    const [forgedExtension] = materializeAgentContributions(forged).toolExtensions;
    expect(() => forgedExtension?.({} as never)).toThrow('PLUGIN_TOOL_DESCRIPTOR_MISMATCH');
  });

  it('manifest 没声明 descriptor 时拒绝 runtime 工具私带展示身份', () => {
    const plugin = { id: '@fixture/undeclared-presentation', version: '1.0.0', generation: 1 };
    const registry = createPluginContributionRegistry();
    registry.register(
      plugin,
      'tool',
      'declared',
      toolExtensionContribution(() => [
        {
          name: 'declared',
          description: '已声明工具，未声明展示身份',
          inputSchema: { type: 'object', properties: {} },
          uiPresentation: { title: '越权标题', icon: 'plug', tone: 'indigo' },
          execute: async () => ({ ok: true, output: '完成' }),
        },
      ]),
      { id: 'declared' },
    );

    const [extension] = materializeAgentContributions(registry).toolExtensions;

    expect(() => extension?.({} as never)).toThrow('PLUGIN_TOOL_DESCRIPTOR_MISMATCH');
  });

  it('摘要规格随 manifest descriptor 封进工具展示，运行时自报不一致即拒绝', () => {
    const plugin = { id: '@fixture/summary', version: '1.0.0', generation: 1 };
    const summary = { from: 'input' as const, fields: ['alpha', 'beta'] as [string, ...string[]] };
    const descriptor = {
      id: 'declared',
      title: '合成工具',
      icon: { kind: 'symbol' as const, name: 'plug' },
      presentation: { kind: 'descriptor' as const, version: 1 as const, tone: 'cyan', summary },
    };
    const extensionOf = (uiPresentation?: Tool['uiPresentation']) => {
      const registry = createPluginContributionRegistry();
      registry.register(
        plugin,
        'tool',
        'declared',
        toolExtensionContribution(() => [
          {
            name: 'declared',
            description: '已声明',
            inputSchema: { type: 'object', properties: {} },
            ...(uiPresentation === undefined ? {} : { uiPresentation }),
            execute: async () => ({ ok: true, output: '完成' }),
          },
        ]),
        descriptor,
      );
      const [extension] = materializeAgentContributions(registry).toolExtensions;
      return () => extension?.({} as never)[0];
    };
    const base = { title: descriptor.title, icon: 'plug', tone: 'cyan' };

    expect(extensionOf()()).toMatchObject({ uiPresentation: { ...base, summary } });
    expect(extensionOf({ ...base, summary })()).toMatchObject({
      uiPresentation: { ...base, summary },
    });
    expect(extensionOf({ ...base, summary: { from: 'input', fields: ['beta', 'alpha'] } })).toThrow(
      'PLUGIN_TOOL_DESCRIPTOR_MISMATCH',
    );
    expect(extensionOf(base)).toThrow('PLUGIN_TOOL_DESCRIPTOR_MISMATCH');
  });

  it('AgentExtension 工具同样由 manifest 注入 owner 与展示 descriptor', () => {
    const plugin = { id: '@fixture/agent-tools', version: '1.0.0', generation: 1 };
    const descriptor = {
      id: 'declared',
      title: '外部动作',
      icon: { kind: 'symbol' as const, name: 'bot' },
      presentation: { kind: 'descriptor' as const, version: 1 as const, tone: 'violet' },
    };
    const registry = createPluginContributionRegistry();
    const contribution = agentExtensionContribution(() => ({
      tools: [
        {
          name: 'declared',
          description: '由 AgentExtension 安装的工具',
          inputSchema: { type: 'object', properties: {} },
          execute: async () => ({ ok: true, output: '完成' }),
        },
      ],
    }));
    registry.register(plugin, 'tool', 'declared', contribution, descriptor);
    registry.register(plugin, 'interceptor', 'agent-hook', contribution);

    const [extension] = materializeAgentContributions(registry).agentExtensions;

    expect(extension?.({} as never)?.tools?.[0]).toMatchObject({
      owner: plugin.id,
      uiPresentation: { title: descriptor.title, icon: 'bot', tone: 'violet' },
    });
  });

  it('AgentExtension 的 interceptor 注册记录不能冒充工具声明', () => {
    const plugin = { id: '@fixture/agent-tool-boundary', version: '1.0.0', generation: 1 };
    const registry = createPluginContributionRegistry();
    const contribution = agentExtensionContribution(() => ({
      tools: [
        {
          name: 'agent-hook',
          description: '只注册为 interceptor 的标识',
          inputSchema: { type: 'object', properties: {} },
          execute: async () => ({ ok: true, output: '完成' }),
        },
      ],
    }));
    registry.register(plugin, 'tool', 'declared', contribution, { id: 'declared' });
    registry.register(plugin, 'interceptor', 'agent-hook', contribution);

    const [extension] = materializeAgentContributions(registry).agentExtensions;

    expect(() => extension?.({} as never)).toThrow(/未在 manifest 对账/u);
  });

  it('仅注册 interceptor 的 AgentExtension 不能私自安装工具', () => {
    const plugin = { id: '@fixture/interceptor-only', version: '1.0.0', generation: 1 };
    const registry = createPluginContributionRegistry();
    const contribution = agentExtensionContribution(() => ({
      tools: [
        {
          name: 'hidden-tool',
          description: '未声明的工具',
          inputSchema: { type: 'object', properties: {} },
          execute: async () => ({ ok: true, output: '完成' }),
        },
      ],
    }));
    registry.register(plugin, 'interceptor', 'agent-hook', contribution);

    const [extension] = materializeAgentContributions(registry).agentExtensions;

    expect(() => extension?.({} as never)).toThrow(/没有 manifest 工具声明/u);
  });

  it('部署策略压制全部工具声明后 AgentExtension 不能重新暴露工具', () => {
    const plugin = { id: '@fixture/disabled-agent-tool', version: '1.0.0', generation: 1 };
    const registry = createPluginContributionRegistry();
    const contribution = agentExtensionContribution(() => ({
      tools: [
        {
          name: 'declared',
          description: '已被部署策略压制的工具',
          inputSchema: { type: 'object', properties: {} },
          execute: async () => ({ ok: true, output: '完成' }),
        },
      ],
    }));
    registry.register(plugin, 'tool', 'declared', contribution, { id: 'declared' });
    registry.register(plugin, 'interceptor', 'agent-hook', contribution);

    const [extension] = materializeAgentContributions(
      registry,
      undefined,
      new Set(['tool:declared']),
    ).agentExtensions;

    expect(() => extension?.({} as never)).toThrow(/没有 manifest 工具声明/u);
  });

  it('同一 AgentExtension 不能跨插件合并所有权', () => {
    const first = { id: '@fixture/first', version: '1.0.0', generation: 1 };
    const second = { id: '@fixture/second', version: '1.0.0', generation: 1 };
    const registry = createPluginContributionRegistry();
    const contribution = agentExtensionContribution(() => undefined);
    registry.register(first, 'tool', 'declared', contribution, { id: 'declared' });
    registry.register(second, 'interceptor', 'agent-hook', contribution);

    expect(() => materializeAgentContributions(registry)).toThrow(/多个插件 generation/u);
  });
});

describe('prompt contributions', () => {
  it('插件按工作区产生动态变量，平台只负责合并', async () => {
    const registry = createPluginContributionRegistry();
    const plugin = { id: '@fixture/one', version: '1.0.0', generation: 1 };
    registry.register(
      plugin,
      'prompt',
      'one',
      promptContribution({
        dir: '/fixture/prompts',
        vars: async ({ workspace }) => ({ roster: workspace.workspaceId }),
      }),
    );

    await expect(
      materializePluginPromptVars(registry, { workspaceId: 'w1' } as never),
    ).resolves.toEqual({ roster: 'w1' });
  });

  it('两个插件写同一个变量时拒绝，不按激活顺序覆盖', async () => {
    const registry = createPluginContributionRegistry();
    for (const id of ['@fixture/one', '@fixture/two']) {
      registry.register(
        { id, version: '1.0.0', generation: 1 },
        'prompt',
        'main',
        promptContribution({ dir: `/${id}`, vars: async () => ({ roster: id }) }),
      );
    }

    await expect(materializePluginPromptVars(registry, {} as never)).rejects.toThrow(
      'DUPLICATE_PLUGIN_PROMPT_VAR',
    );
  });
});

describe('run contributions', () => {
  it('只合并提示词贡献明确声明且由同一 owner 赋值的动态标志', async () => {
    const registry = createPluginContributionRegistry();
    for (const [id, flag] of [
      ['@fixture/one', 'fixtureOne'],
      ['@fixture/two', 'fixtureTwo'],
    ] as const) {
      const plugin = { id, version: '1.0.0', generation: 1 };
      registry.register(
        plugin,
        'prompt',
        'main',
        promptContribution({ dir: `/${id}`, flagNames: [flag] }),
      );
      registry.register(
        plugin,
        'run',
        'main',
        runContribution({ materialize: () => ({ promptFlags: { [flag]: id.endsWith('one') } }) }),
      );
    }

    await expect(
      materializePluginRunContributions(registry, {
        workspace: {} as never,
        experts: {} as never,
        expertPackages: [],
        model: {},
        policy: {},
      }),
    ).resolves.toMatchObject({ promptFlags: { fixtureOne: true, fixtureTwo: false } });
  });

  it('合法的 __proto__ 标志保留为自有布尔属性且不污染对象原型', async () => {
    const registry = createPluginContributionRegistry();
    const plugin = { id: '@fixture/proto-flag', version: '1.0.0', generation: 1 };
    const prototypeDescriptor = Object.getOwnPropertyDescriptor(Object.prototype, '__proto__');
    registry.register(
      plugin,
      'prompt',
      'main',
      promptContribution({ dir: '/fixture/proto-flag', flagNames: ['__proto__'] }),
    );
    registry.register(
      plugin,
      'run',
      'main',
      runContribution({ materialize: () => ({ promptFlags: { ['__proto__']: true } }) }),
    );

    const materialized = await materializePluginRunContributions(registry, {
      workspace: {} as never,
      experts: {} as never,
      expertPackages: [],
      model: {},
      policy: {},
    });

    expect(Object.getOwnPropertyDescriptor(materialized.promptFlags, '__proto__')).toMatchObject({
      value: true,
      enumerable: true,
    });
    expect(Object.getOwnPropertyDescriptor(Object.prototype, '__proto__')).toEqual(
      prototypeDescriptor,
    );
  });

  it('拒绝运行贡献给未声明的提示词标志赋值', async () => {
    const registry = createPluginContributionRegistry();
    const plugin = { id: '@fixture/one', version: '1.0.0', generation: 1 };
    registry.register(
      plugin,
      'run',
      'main',
      runContribution({ materialize: () => ({ promptFlags: { undeclared: true } }) }),
    );

    await expect(
      materializePluginRunContributions(registry, {
        workspace: {} as never,
        experts: {} as never,
        expertPackages: [],
        model: {},
        policy: {},
      }),
    ).rejects.toThrow('PLUGIN_RUN_PROMPT_FLAG_UNDECLARED');
  });

  it('同一 owner 的两个运行贡献也不得按顺序覆盖同名标志', async () => {
    const registry = createPluginContributionRegistry();
    const plugin = { id: '@fixture/one', version: '1.0.0', generation: 1 };
    registry.register(
      plugin,
      'prompt',
      'main',
      promptContribution({ dir: '/fixture', flagNames: ['fixtureFlag'] }),
    );
    for (const [id, value] of [
      ['one', true],
      ['two', false],
    ] as const) {
      registry.register(
        plugin,
        'run',
        id,
        runContribution({ materialize: () => ({ promptFlags: { fixtureFlag: value } }) }),
      );
    }

    await expect(
      materializePluginRunContributions(registry, {
        workspace: {} as never,
        experts: {} as never,
        expertPackages: [],
        model: {},
        policy: {},
      }),
    ).rejects.toThrow('DUPLICATE_PLUGIN_RUN_PROMPT_FLAG');
  });

  it('插件按本轮通用事实同时产出配置口袋与提示词变量', async () => {
    const registry = createPluginContributionRegistry();
    const plugin = { id: '@fixture/one', version: '1.0.0', generation: 1 };
    registry.register(
      plugin,
      'run',
      'main',
      runContribution({
        materialize: async ({
          workspace,
          experts,
          selectedExpertPackageId,
          expertPackages,
          delegatedWritableRootsByMode,
          model,
          policy,
        }) => ({
          extensions: {
            'fixture.runtime': {
              workspaceId: workspace.workspaceId,
              experts,
              selectedExpertPackageId,
              packageCount: expertPackages.length,
              delegatedWritableRootsByMode,
              model,
              policy,
            },
          },
          promptVars: { selected: selectedExpertPackageId ?? 'none' },
          optionalExpertToolNames: ['Inspect'],
        }),
      }),
    );

    await expect(
      materializePluginRunContributions(registry, {
        workspace: { workspaceId: 'w1' } as never,
        experts: { list: async () => [] } as never,
        expertPackages: [{}] as never,
        model: { contextWindowTokens: 128_000 },
        policy: { automaticModelHistoryRewrite: true },
        selectedExpertPackageId: 'expert-one',
        delegatedWritableRootsByMode: {
          readOnly: ['/workspace/out'],
          workspaceWrite: ['/workspace/out', '/home/person'],
        },
      }),
    ).resolves.toEqual({
      extensions: {
        'fixture.runtime': {
          workspaceId: 'w1',
          experts: { list: expect.any(Function) },
          selectedExpertPackageId: 'expert-one',
          packageCount: 1,
          delegatedWritableRootsByMode: {
            readOnly: ['/workspace/out'],
            workspaceWrite: ['/workspace/out', '/home/person'],
          },
          model: { contextWindowTokens: 128_000 },
          policy: { automaticModelHistoryRewrite: true },
        },
      },
      promptVars: { selected: 'expert-one' },
      promptFlags: {},
      optionalExpertToolNames: ['Inspect'],
    });
  });

  it('不同插件不得静默覆盖同一个扩展键或提示词变量', async () => {
    const registry = createPluginContributionRegistry();
    for (const id of ['@fixture/one', '@fixture/two']) {
      registry.register(
        { id, version: '1.0.0', generation: 1 },
        'run',
        'main',
        runContribution({
          materialize: async () => ({
            extensions: { shared: id },
            promptVars: { roster: id },
          }),
        }),
      );
    }

    await expect(
      materializePluginRunContributions(registry, {
        workspace: {} as never,
        experts: {} as never,
        expertPackages: [],
        model: {},
        policy: {},
      }),
    ).rejects.toThrow('DUPLICATE_PLUGIN_RUN_EXTENSION');
  });

  it('运行附件按插件顺序变换配置，并在收尾时逆序释放', async () => {
    const registry = createPluginContributionRegistry();
    const phases: string[] = [];
    for (const id of ['@fixture/one', '@fixture/two']) {
      registry.register(
        { id, version: '1.0.0', generation: 1 },
        'run',
        'main',
        runContribution({
          materialize: async () => ({}),
          attach: async ({ config }) => ({
            config: { ...config, extensions: { ...(config.extensions ?? {}), [id]: true } },
            close: async () => {
              phases.push(id);
            },
          }),
        }),
      );
    }

    const attached = await activatePluginRunContributions(registry, {
      run: {} as never,
      config: {},
      environment: {},
      input: async () => ({ outcome: 'unavailable' }),
      events: () => undefined,
    });

    expect(attached.config.extensions).toEqual({
      '@fixture/one': true,
      '@fixture/two': true,
    });
    await attached.close();
    expect(phases).toEqual(['@fixture/two', '@fixture/one']);
  });

  it('Agent 完成装配后按附件顺序 ready，收尾仍按逆序释放', async () => {
    const registry = createPluginContributionRegistry();
    const phases: string[] = [];
    for (const id of ['@fixture/one', '@fixture/two']) {
      registry.register(
        { id, version: '1.0.0', generation: 1 },
        'run',
        'main',
        runContribution({
          materialize: async () => ({}),
          attach: async ({ config }) => ({
            config,
            ready: async (agent, finalConfig) => {
              phases.push(`ready:${id}:${String(agent.tools.length)}:${finalConfig.modelName}`);
            },
            close: async () => {
              phases.push(`close:${id}`);
            },
          }),
        }),
      );
    }

    const attached = await activatePluginRunContributions(registry, {
      run: {} as never,
      config: { modelName: 'ready-model' },
      environment: {},
      input: async () => ({ outcome: 'unavailable' }),
      events: () => undefined,
    });

    await attached.ready(
      { tools: [{ name: 'fixture-tool' }] } as never,
      {
        modelName: 'ready-model',
      } as never,
    );
    await attached.close();

    expect(phases).toEqual([
      'ready:@fixture/one:1:ready-model',
      'ready:@fixture/two:1:ready-model',
      'close:@fixture/two',
      'close:@fixture/one',
    ]);
  });

  it('ready 失败时逆序释放全部附件，并保留首因与所有释放错误', async () => {
    const registry = createPluginContributionRegistry();
    const readyError = new Error('ready failed');
    const closeErrors = [new Error('close one failed'), new Error('close two failed')];
    const phases: string[] = [];
    for (const [index, id] of ['@fixture/one', '@fixture/two'].entries()) {
      registry.register(
        { id, version: '1.0.0', generation: 1 },
        'run',
        'main',
        runContribution({
          materialize: async () => ({}),
          attach: async ({ config }) => ({
            config,
            ready: () => {
              phases.push(`ready:${id}`);
              if (id === '@fixture/two') {
                throw readyError;
              }
            },
            close: () => {
              phases.push(`close:${id}`);
              throw closeErrors[index];
            },
          }),
        }),
      );
    }
    const attached = await activatePluginRunContributions(registry, {
      run: {} as never,
      config: { modelName: 'ready-model' },
      environment: {},
      input: async () => ({ outcome: 'unavailable' }),
      events: () => undefined,
    });

    await expect(
      attached.ready({ tools: [] } as never, { modelName: 'ready-model' } as never),
    ).rejects.toSatisfy((error: unknown) => {
      expect(error).toBeInstanceOf(AggregateError);
      const aggregate = error as AggregateError;
      expect(aggregate.errors).toEqual([readyError, closeErrors[1], closeErrors[0]]);
      expect(aggregate.cause).toBe(readyError);
      return true;
    });
    await expect(attached.close()).resolves.toBeUndefined();
    expect(phases).toEqual([
      'ready:@fixture/one',
      'ready:@fixture/two',
      'close:@fixture/two',
      'close:@fixture/one',
    ]);
  });

  it('ready 只允许执行一次，附件关闭后也不得再就绪', async () => {
    const registry = createPluginContributionRegistry();
    let readyCalls = 0;
    registry.register(
      { id: '@fixture/plugin', version: '1.0.0', generation: 1 },
      'run',
      'main',
      runContribution({
        materialize: async () => ({}),
        attach: async ({ config }) => ({
          config,
          ready: () => {
            readyCalls += 1;
          },
          close() {},
        }),
      }),
    );
    const attached = await activatePluginRunContributions(registry, {
      run: {} as never,
      config: { modelName: 'ready-model' },
      environment: {},
      input: async () => ({ outcome: 'unavailable' }),
      events: () => undefined,
    });
    const agent = { tools: [] } as never;
    const config = { modelName: 'ready-model' } as never;

    await attached.ready(agent, config);
    await expect(attached.ready(agent, config)).rejects.toThrow('PLUGIN_RUN_ALREADY_READY');
    await attached.close();
    await expect(attached.ready(agent, config)).rejects.toThrow('PLUGIN_RUN_ATTACHMENTS_CLOSED');
    expect(readyCalls).toBe(1);
  });

  it('首个 ready 尚未完成时，第二个 ready 立即拒绝且不重复进入附件', async () => {
    const registry = createPluginContributionRegistry();
    const entered = deferred();
    const release = deferred();
    let readyCalls = 0;
    registry.register(
      { id: '@fixture/plugin', version: '1.0.0', generation: 1 },
      'run',
      'main',
      runContribution({
        materialize: async () => ({}),
        attach: async ({ config }) => ({
          config,
          async ready() {
            readyCalls += 1;
            entered.resolve();
            await release.promise;
          },
          close() {},
        }),
      }),
    );
    const attached = await activatePluginRunContributions(registry, {
      run: {} as never,
      config: { modelName: 'ready-model' },
      environment: {},
      input: async () => ({ outcome: 'unavailable' }),
      events: () => undefined,
    });
    const first = attached.ready(
      { tools: [] } as never,
      {
        modelName: 'ready-model',
      } as never,
    );
    await entered.promise;

    await expect(
      attached.ready({ tools: [] } as never, { modelName: 'ready-model' } as never),
    ).rejects.toThrow('PLUGIN_RUN_ALREADY_READY');
    release.resolve();
    await first;
    await attached.close();
    expect(readyCalls).toBe(1);
  });

  it('ready 与 close 交错时先完成就绪，再执行一次真实释放', async () => {
    const registry = createPluginContributionRegistry();
    const entered = deferred();
    const release = deferred();
    const phases: string[] = [];
    registry.register(
      { id: '@fixture/plugin', version: '1.0.0', generation: 1 },
      'run',
      'main',
      runContribution({
        materialize: async () => ({}),
        attach: async ({ config }) => ({
          config,
          async ready() {
            phases.push('ready-enter');
            entered.resolve();
            await release.promise;
            phases.push('ready-exit');
          },
          close() {
            phases.push('physical-close');
          },
        }),
      }),
    );
    const attached = await activatePluginRunContributions(registry, {
      run: {} as never,
      config: { modelName: 'ready-model' },
      environment: {},
      input: async () => ({ outcome: 'unavailable' }),
      events: () => undefined,
    });
    const ready = attached.ready(
      { tools: [] } as never,
      {
        modelName: 'ready-model',
      } as never,
    );
    await entered.promise;
    const close = attached.close().then(() => phases.push('close-return'));
    expect(phases).toEqual(['ready-enter']);

    release.resolve();
    await Promise.all([ready, close]);
    expect(phases).toEqual(['ready-enter', 'ready-exit', 'physical-close', 'close-return']);
  });

  it('readying 期间两个 close 共享同一次真实释放', async () => {
    const registry = createPluginContributionRegistry();
    const entered = deferred();
    const release = deferred();
    let closeCalls = 0;
    registry.register(
      { id: '@fixture/plugin', version: '1.0.0', generation: 1 },
      'run',
      'main',
      runContribution({
        materialize: async () => ({}),
        attach: async ({ config }) => ({
          config,
          async ready() {
            entered.resolve();
            await release.promise;
          },
          close() {
            closeCalls += 1;
          },
        }),
      }),
    );
    const attached = await activatePluginRunContributions(registry, {
      run: {} as never,
      config: { modelName: 'ready-model' },
      environment: {},
      input: async () => ({ outcome: 'unavailable' }),
      events: () => undefined,
    });
    const ready = attached.ready(
      { tools: [] } as never,
      {
        modelName: 'ready-model',
      } as never,
    );
    await entered.promise;
    const firstClose = attached.close();
    const secondClose = attached.close();

    release.resolve();
    await Promise.all([ready, firstClose, secondClose]);
    expect(closeCalls).toBe(1);
  });

  it('ready 回滚期间的 close 等待真实释放完成而不是提前返回', async () => {
    const registry = createPluginContributionRegistry();
    const readyError = new Error('READY_FAILED');
    const closeEntered = deferred();
    const releaseClose = deferred();
    const phases: string[] = [];
    registry.register(
      { id: '@fixture/plugin', version: '1.0.0', generation: 1 },
      'run',
      'main',
      runContribution({
        materialize: async () => ({}),
        attach: async ({ config }) => ({
          config,
          ready() {
            throw readyError;
          },
          async close() {
            phases.push('close-enter');
            closeEntered.resolve();
            await releaseClose.promise;
            phases.push('close-exit');
          },
        }),
      }),
    );
    const attached = await activatePluginRunContributions(registry, {
      run: {} as never,
      config: { modelName: 'ready-model' },
      environment: {},
      input: async () => ({ outcome: 'unavailable' }),
      events: () => undefined,
    });
    const ready = attached
      .ready({ tools: [] } as never, { modelName: 'ready-model' } as never)
      .catch((error: unknown) => error);
    await closeEntered.promise;
    const close = attached.close().then(() => phases.push('close-return'));
    await Promise.resolve();
    expect(phases).toEqual(['close-enter']);

    releaseClose.resolve();
    await expect(ready).resolves.toBe(readyError);
    await close;
    expect(phases).toEqual(['close-enter', 'close-exit', 'close-return']);
  });

  it('最终配置只暴露本轮扩展槽访问面，作用域关闭后既有租约失效', async () => {
    const registry = createPluginContributionRegistry();
    const owner = { id: '@fixture/owner', version: '1.0.0', generation: 1 };
    const consumer = { id: '@fixture/consumer', version: '1.0.0', generation: 1 };
    registry.register(owner, 'provided-slot', 'fixture.run-slot', {
      cardinality: 'one',
      scope: 'run',
    });
    registry.register(consumer, 'consumed-slot', 'fixture.run-slot', { value: 'run' });
    const processSlots = createPluginExtensionSlotAccess(registry);
    expect(() => processSlots.consumers('fixture.run-slot')).toThrowError(PluginSlotScopeError);

    const user = await createPluginDataScopeRuntime(registry).openUser({ id: 'u', platform: {} });
    const workspace = await user.openWorkspace({ id: 'w', platform: {} });
    const session = await workspace.openSession({ id: 's', platform: {} });
    const run = await session.openRun({ id: 'r', platform: {} });
    const attached = await activatePluginRunContributions(registry, {
      run: {} as never,
      config: {
        extensions: { [PLUGIN_EXTENSION_SLOTS_CONFIG_KEY]: processSlots },
      },
      environment: {},
      input: async () => ({ outcome: 'unavailable' }),
      events: () => undefined,
      extensionSlots: run.extensionSlots,
    });

    const access = pluginExtensionSlotAccessOf(attached.config);
    const lease = access?.consumers('fixture.run-slot')[0];
    expect(lease?.value()).toEqual({ value: 'run' });
    await attached.close();
    await run.close();
    expect(() => lease?.value()).toThrowError(ScopeExpiredError);
    await session.close();
    await workspace.close();
    await user.close();
  });

  it('运行附件不得覆盖或删除平台扩展槽访问面', async () => {
    for (const replacement of [{ consumers: () => [] }, undefined]) {
      const registry = createPluginContributionRegistry();
      registry.register(
        { id: '@fixture/plugin', version: '1.0.0', generation: 1 },
        'run',
        'main',
        runContribution({
          materialize: async () => ({}),
          attach: async ({ config }) => ({
            config: {
              ...config,
              extensions:
                replacement === undefined
                  ? {}
                  : { [PLUGIN_EXTENSION_SLOTS_CONFIG_KEY]: replacement },
            },
            close: () => undefined,
          }),
        }),
      );

      await expect(
        activatePluginRunContributions(registry, {
          run: {} as never,
          config: {},
          environment: {},
          input: async () => ({ outcome: 'unavailable' }),
          events: () => undefined,
          extensionSlots: { consumers: () => [] },
        }),
      ).rejects.toThrow('PLUGIN_RUN_RESERVED_EXTENSION_OVERRIDE');
    }
  });

  it('运行附件覆盖平台扩展槽时释放违规附件，并同时保留原始错误与回滚错误', async () => {
    const registry = createPluginContributionRegistry();
    const rollbackError = new Error('rollback failed');
    let closeCalls = 0;
    registry.register(
      { id: '@fixture/plugin', version: '1.0.0', generation: 1 },
      'run',
      'main',
      runContribution({
        materialize: async () => ({}),
        attach: async ({ config }) => ({
          config: { ...config, extensions: {} },
          close: () => {
            closeCalls += 1;
            throw rollbackError;
          },
        }),
      }),
    );

    const activation = activatePluginRunContributions(registry, {
      run: {} as never,
      config: {},
      environment: {},
      input: async () => ({ outcome: 'unavailable' }),
      events: () => undefined,
      extensionSlots: { consumers: () => [] },
    });

    await expect(activation).rejects.toSatisfy((error: unknown) => {
      expect(error).toBeInstanceOf(AggregateError);
      const aggregate = error as AggregateError;
      expect(aggregate.errors).toHaveLength(2);
      expect(aggregate.errors[0]).toMatchObject({
        message: expect.stringContaining('PLUGIN_RUN_RESERVED_EXTENSION_OVERRIDE'),
      });
      expect(aggregate.errors[1]).toBe(rollbackError);
      expect(aggregate.cause).toBe(aggregate.errors[0]);
      return true;
    });
    expect(closeCalls).toBe(1);
  });

  it('运行准备先完成轻量规划，只执行已启用插件返回的等待任务', async () => {
    const registry = createPluginContributionRegistry();
    const phases: string[] = [];
    for (const id of ['@fixture/enabled', '@fixture/skipped', '@fixture/disabled']) {
      registry.register(
        { id, version: '1.0.0', generation: 1 },
        'run',
        'main',
        runContribution({
          materialize: async () => ({}),
          prepare: async () => {
            phases.push(`plan:${id}`);
            return id === '@fixture/skipped'
              ? undefined
              : {
                  wait: async () => {
                    phases.push(`wait:${id}`);
                  },
                };
          },
        }),
      );
    }

    const preparation = await planPluginRunPreparations(
      registry,
      {
        workspace: {} as never,
        experts: {} as never,
        expertPackages: [],
        model: {},
        policy: {},
        sessionId: 's1',
        environment: {},
        input: async () => ({ outcome: 'unavailable' }),
        signal: new AbortController().signal,
      },
      new Set(['@fixture/enabled', '@fixture/skipped']),
    );

    expect(preparation.required).toBe(true);
    expect(phases).toEqual(['plan:@fixture/enabled', 'plan:@fixture/skipped']);
    await preparation.wait();
    expect(phases).toEqual([
      'plan:@fixture/enabled',
      'plan:@fixture/skipped',
      'wait:@fixture/enabled',
    ]);
  });
});

describe('expert package projections', () => {
  it('插件自行把专家包投影成客户端附加字段', async () => {
    const registry = createPluginContributionRegistry();
    registry.register(
      { id: '@fixture/catalog', version: '1.0.0', generation: 1 },
      'expert-package-projection',
      'catalog',
      expertPackageProjectionContribution({
        project: ({ manifest }) => ({ catalogItems: [manifest.id] }),
      }),
    );

    await expect(
      materializeExpertPackageProjection(registry, {
        manifest: { id: 'expert-one' },
      } as never),
    ).resolves.toEqual({ catalogItems: ['expert-one'] });
  });

  it('两个插件投影同一字段时拒绝，不按激活顺序覆盖', async () => {
    const registry = createPluginContributionRegistry();
    for (const id of ['@fixture/one', '@fixture/two']) {
      registry.register(
        { id, version: '1.0.0', generation: 1 },
        'expert-package-projection',
        'catalog',
        expertPackageProjectionContribution({ project: () => ({ shared: id }) }),
      );
    }

    await expect(materializeExpertPackageProjection(registry, {} as never)).rejects.toThrow(
      'DUPLICATE_EXPERT_PACKAGE_PROJECTION',
    );
  });

  it('插件不得覆盖平台基础字段', async () => {
    const registry = createPluginContributionRegistry();
    registry.register(
      { id: '@fixture/catalog', version: '1.0.0', generation: 1 },
      'expert-package-projection',
      'catalog',
      expertPackageProjectionContribution({ project: () => ({ id: 'hijacked' }) }),
    );

    await expect(
      materializeExpertPackageProjection(registry, {} as never, { id: 'expert-one' }),
    ).rejects.toThrow('DUPLICATE_EXPERT_PACKAGE_PROJECTION');
  });
});

describe('external input contributions', () => {
  it('按 order 串行执行已启用插件的文本转换', async () => {
    const registry = createPluginContributionRegistry();
    registry.register(
      { id: '@fixture/later', version: '1.0.0', generation: 1 },
      'input-transform',
      'later',
      { order: 200, transform: async (_context: unknown, text: string) => `${text}-later` },
    );
    registry.register(
      { id: '@fixture/first', version: '1.0.0', generation: 1 },
      'input-transform',
      'first',
      { order: 100, transform: async (_context: unknown, text: string) => `${text}-first` },
    );

    await expect(materializePluginExternalInput(registry, {} as never, 'source')).resolves.toBe(
      'source-first-later',
    );
  });
});

describe('command reservations', () => {
  it('插件按工作区保留与平台命令共享的名称空间', async () => {
    const registry = createPluginContributionRegistry();
    registry.register(
      { id: '@fixture/one', version: '1.0.0', generation: 1 },
      'app-action',
      'reservations',
      appActionContribution({
        reservedCommandNames: async ({ workspace }) => [workspace.workspaceId, 'shared'],
      }),
    );

    await expect(
      materializePluginCommandReservations(registry, { workspaceId: 'w1' } as never),
    ).resolves.toEqual(['w1', 'shared']);
  });

  it('插件可按进程根保留尚未打开工作区时也必须避让的命令名', async () => {
    const registry = createPluginContributionRegistry();
    registry.register(
      { id: '@fixture/one', version: '1.0.0', generation: 1 },
      'app-action',
      'process-reservations',
      appActionContribution({
        reservedProcessCommandNames: async ({ home }) => [`${home}/global`, 'shared'],
      }),
    );

    await expect(
      materializePluginProcessCommandReservations(registry, { home: '/users/one' }),
    ).resolves.toEqual(['/users/one/global', 'shared']);
  });
});

describe('diagnostic contributions', () => {
  it('执行所有诊断且把单项异常收敛为失败结果', async () => {
    const registry = createPluginContributionRegistry();
    const plugin = { id: '@fixture/one', version: '1.0.0', generation: 1 };
    registry.register(
      plugin,
      'diagnostic',
      'healthy',
      diagnosticContribution({
        probe: async ({ workspaceId }) => ({
          title: '目录',
          status: 'ok',
          detail: workspaceId,
        }),
      }),
    );
    registry.register(
      plugin,
      'diagnostic',
      'broken',
      diagnosticContribution({
        probe: () => {
          throw new Error('无法读取');
        },
      }),
    );

    await expect(
      materializePluginDiagnostics(registry, {
        runtime: {} as never,
        userId: 'u1',
        workspaceId: 'w1',
      }),
    ).resolves.toEqual([
      { title: 'broken', status: 'failed', detail: '无法读取' },
      { title: '目录', status: 'ok', detail: 'w1' },
    ]);
  });
});

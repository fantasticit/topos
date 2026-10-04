import type { ToolExtension } from '@topos/core';
import type { AgentExtension, RunInterceptor } from '@topos/core/extension';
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
  toolExtensionContribution,
} from '@topos/plugin-node-api';
import { describe, expect, it } from 'vitest';

import {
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
  materializePluginPromptVars,
  materializePluginRunContributions,
  activatePluginRunContributions,
  planPluginRunPreparations,
} from '@/index.js';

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
      agentExtensions: [agent],
      runInterceptors: [interceptor],
    });
    expect(materialized.toolExtensions).toHaveLength(1);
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
          delegatedWritableRoots,
        }) => ({
          extensions: {
            'fixture.runtime': {
              workspaceId: workspace.workspaceId,
              experts,
              selectedExpertPackageId,
              packageCount: expertPackages.length,
              delegatedWritableRoots,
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
        selectedExpertPackageId: 'expert-one',
        delegatedWritableRoots: ['/workspace/out'],
      }),
    ).resolves.toEqual({
      extensions: {
        'fixture.runtime': {
          workspaceId: 'w1',
          experts: { list: expect.any(Function) },
          selectedExpertPackageId: 'expert-one',
          packageCount: 1,
          delegatedWritableRoots: ['/workspace/out'],
        },
      },
      promptVars: { selected: 'expert-one' },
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

import { describe, expect, it, vi } from 'vitest';

import {
  applyKernelPluginRuntimeContexts,
  activateKernelPluginDefinition,
  createKernelPluginRegistry,
  installKernelPluginProcess,
  type KernelPluginProcessContext,
  type KernelPluginRegistry,
} from '@/composition/kernel-plugins';
import type { AgentConfig } from '@/composition/agent';
import type { ProcessContext } from '@/composition/process';
import type { RunContext } from '@/composition/run';
import { runInterceptors } from '@/composition/interceptors';

const processContext = Object.freeze({ level: 'process' }) as unknown as ProcessContext;

describe('内核插件纵向贡献注册面', () => {
  it('旧诊断采集器的任意事实返回仍可注册，新呈现契约不收紧旧源码类型', async () => {
    const registrar = createKernelPluginRegistry();
    const collect = async (): Promise<unknown> => 42;
    registrar.forPlugin('legacy').addDiagnostic({ id: 'raw', collect });
    expect(
      await registrar.diagnostics[0]?.contribution.collect?.({
        process: processContext,
        adapters: {},
      }),
    ).toBe(42);
    registrar.dispose();
  });
  it('重复activate在事务前拒绝，不回滚已经生效的同owner贡献', async () => {
    const registrar = createKernelPluginRegistry();
    const definition = {
      manifest: {
        id: 'retained',
        version: '1',
        entry: 'index.js',
        registers: {
          tools: [],
          events: [],
          interceptors: [],
          experts: [],
          ui: [],
          prompts: [],
          commands: [],
        },
      },
      activate(registry: KernelPluginRegistry) {
        registry.addCapability({ id: 'retained', requires: [] });
      },
    };
    await activateKernelPluginDefinition(registrar, definition);
    await expect(activateKernelPluginDefinition(registrar, definition)).rejects.toThrow();
    expect(registrar.capabilities.map((one) => one.contribution.id)).toEqual(['retained']);
    registrar.dispose();
  });
  it('事件呈现贡献按owner冲突检查并随整表释放', () => {
    const registrar = createKernelPluginRegistry();
    const presentation = { id: 'fixture.row', eventType: 'fixture.changed', summarize: () => [] };
    registrar.forPlugin('fixture').addEventPresentation(presentation);
    expect(registrar.eventPresentations).toEqual([
      { pluginId: 'fixture', contribution: presentation },
    ]);
    expect(() => registrar.forPlugin('fixture').addEventPresentation(presentation)).toThrow();
    registrar.dispose();
    expect(registrar.eventPresentations).toEqual([]);
  });
  it('同一builtin实现跨注册面共享引用，只在最后释放时摘除且拒绝异实现', () => {
    const first = createKernelPluginRegistry();
    const second = createKernelPluginRegistry();
    const entry = { id: 'shared.early', order: 120, attach: () => undefined };
    first.forPlugin('shared', undefined, { provenance: 'builtin' }).addRunInterceptor(entry);
    second.forPlugin('shared', undefined, { provenance: 'builtin' }).addRunInterceptor(entry);
    expect(() =>
      second
        .forPlugin('shared', undefined, { provenance: 'builtin' })
        .addRunInterceptor({ ...entry, attach: () => undefined }),
    ).toThrow();
    first.dispose();
    expect(runInterceptors().some((one) => one.id === entry.id)).toBe(true);
    second.dispose();
    expect(runInterceptors().some((one) => one.id === entry.id)).toBe(false);
  });
  it('整表卸载也清除没有事件与拦截器 disposer 的纯收集贡献', () => {
    const registrar = createKernelPluginRegistry();
    const plugin = registrar.forPlugin('pure');
    plugin.addCapability({ id: 'pure', requires: [] });
    plugin.addSlashCommand({
      name: 'pure',
      summary: '纯贡献',
      action: { kind: 'insert', template: 'one' },
    });
    plugin.addRuntimeContext({ id: 'pure.runtime', contribute: () => ({}) });
    registrar.dispose();
    expect(registrar.capabilities).toEqual([]);
    expect(registrar.commands).toEqual([]);
    expect(registrar.runtimeContexts).toEqual([]);
  });
  it('builtin来源不绕过区间闸，普通已授信插件也可声明准备阶段', async () => {
    const registrar = createKernelPluginRegistry();
    expect(() =>
      registrar
        .forPlugin('fixture', undefined, { provenance: 'builtin' })
        .addRunInterceptor({ id: 'fixture.low', order: 20, attach: () => undefined }),
    ).toThrow();
    registrar.forPlugin('fixture').addRunInterceptor({
      id: 'fixture.prepare',
      phase: 'preparation',
      order: 120,
      attach: () => undefined,
    });
    expect(runInterceptors().find((one) => one.id === 'fixture.prepare')?.phase).toBe(
      'preparation',
    );
    registrar.dispose();
  });
  it('activate 中途失败时原子回滚该插件已经登记的所有贡献', async () => {
    const registrar = createKernelPluginRegistry();

    await expect(
      activateKernelPluginDefinition(registrar, {
        manifest: {
          id: 'broken',
          version: '1.0.0',
          entry: 'index.mjs',
          registers: {
            tools: [],
            events: [],
            interceptors: [],
            experts: [],
            ui: [],
            prompts: [],
            commands: [],
            capabilities: ['broken'],
          },
        },
        activate(registry): void {
          registry.addCapability({ id: 'broken', requires: [] });
          registry.addControlMethod({ name: 'list', run: async () => [] });
          throw new Error('activate failed');
        },
      }),
    ).rejects.toThrow('activate failed');
    expect(registrar.capabilities).toEqual([]);
    expect(registrar.controlMethods).toEqual([]);
  });

  it('所有贡献都由 forPlugin 绑定所有者，插件不自报身份', () => {
    const registrar = createKernelPluginRegistry();
    const plugin = registrar.forPlugin('@topos/plugin-clock');

    plugin.addCapability({ id: 'clock', requires: [] });
    plugin.addControlMethod({ name: 'list', run: async () => [] });
    plugin.addCliCommand({
      name: 'clock',
      summary: '管理时钟',
      run: async () => 0,
    });
    plugin.addProcessLifecycle({ id: 'scheduler', install: () => undefined });
    plugin.addDiagnostic({ id: 'health', collect: async () => ({ state: 'running' }) });
    plugin.addScopedService({
      key: 'clock.store',
      scope: 'process',
      create: () => ({ ready: true }),
    });
    plugin.addRuntimeContext({ id: 'clock.runtime', contribute: () => ({ extensions: {} }) });

    expect(registrar.capabilities[0]?.pluginId).toBe('@topos/plugin-clock');
    expect(registrar.controlMethods[0]?.pluginId).toBe('@topos/plugin-clock');
    expect(registrar.cliCommands[0]?.pluginId).toBe('@topos/plugin-clock');
    expect(registrar.processLifecycles[0]?.pluginId).toBe('@topos/plugin-clock');
    expect(registrar.diagnostics[0]?.pluginId).toBe('@topos/plugin-clock');
    expect(registrar.scopedServices[0]?.pluginId).toBe('@topos/plugin-clock');
    expect(registrar.runtimeContexts[0]?.pluginId).toBe('@topos/plugin-clock');
  });

  it('控制方法、顶层命令与作用域服务重名时 fail-closed，失败项不进入注册表', () => {
    const registrar = createKernelPluginRegistry();
    const first = registrar.forPlugin('first');
    const second = registrar.forPlugin('second');
    first.addControlMethod({ name: 'list', run: async () => [] });
    first.addCliCommand({ name: 'clock', summary: '第一条', run: async () => 0 });
    first.addScopedService({ key: 'shared', scope: 'process', create: () => 1 });

    expect(() => second.addControlMethod({ name: 'first.list', run: async () => [] })).toThrow();
    expect(() =>
      second.addCliCommand({ name: 'clock', summary: '第二条', run: async () => 0 }),
    ).toThrow();
    expect(() =>
      second.addScopedService({ key: 'shared', scope: 'process', create: () => 2 }),
    ).toThrow();
    expect(registrar.controlMethods).toHaveLength(1);
    expect(registrar.cliCommands).toHaveLength(1);
    expect(registrar.scopedServices).toHaveLength(1);
  });

  it('插件顶层命令不得占用组合根保留的核心命令', () => {
    const registrar = createKernelPluginRegistry({ reservedCliCommands: ['run'] });

    expect(() =>
      registrar.forPlugin('clock').addCliCommand({
        name: 'run',
        summary: '运行时钟',
        run: async () => 0,
      }),
    ).toThrow();
    expect(registrar.cliCommands).toEqual([]);
  });

  it('CLI 贡献只经领域无关 services 打开进程、读取墙钟与后台健康', async () => {
    const registrar = createKernelPluginRegistry();
    registrar.forPlugin('clock').addCliCommand({
      name: 'clock',
      summary: '查看时钟',
      run: async ({ services }) => {
        const opened = await services.openProcess();
        opened.dispose();
        return services.daemonHealth().state === 'running' && services.now() === 42 ? 0 : 1;
      },
    });
    const dispose = vi.fn();

    const code = await registrar.cliCommands[0]?.command.run({
      argv: [],
      env: {},
      cwd: '/workspace',
      io: { out: vi.fn(), err: vi.fn() },
      services: {
        openProcess: async () => ({
          process: processContext,
          userId: 'user',
          home: '/home',
          dispose,
        }),
        now: () => 42,
        daemonHealth: () => ({
          state: 'running',
          reason: 'healthy',
          supervision: 'platform',
          lastScheduledEpochMs: 40,
          pid: 1,
        }),
      },
    });

    expect(code).toBe(0);
    expect(dispose).toHaveBeenCalledOnce();
  });

  it('disposePlugin 把该插件的收集面与进程级注册全部摘掉，不影响别的插件', () => {
    const registrar = createKernelPluginRegistry();
    for (const id of ['first', 'second']) {
      const plugin = registrar.forPlugin(id);
      plugin.addCapability({ id, requires: [] });
      plugin.addControlMethod({ name: 'list', run: async () => [] });
      plugin.addCliCommand({ name: id, summary: id, run: async () => 0 });
      plugin.addProcessLifecycle({ id: 'worker', install: () => undefined });
      plugin.addDiagnostic({ id: 'health', collect: async () => ({ id }) });
      plugin.addScopedService({ key: `${id}.store`, scope: 'process', create: () => id });
      plugin.addRuntimeContext({ id: 'runtime', contribute: () => ({ extensions: {} }) });
    }

    registrar.disposePlugin('first');

    for (const values of [
      registrar.capabilities,
      registrar.controlMethods,
      registrar.cliCommands,
      registrar.processLifecycles,
      registrar.diagnostics,
      registrar.scopedServices,
      registrar.runtimeContexts,
    ]) {
      expect(values.map((one) => one.pluginId)).toEqual(['second']);
    }
  });
});

describe('process 生命周期安装', () => {
  it('组合根可停用失败插件并继续安装其余生命周期', async () => {
    const registrar = createKernelPluginRegistry();
    const off = vi.fn();
    registrar.forPlugin('bad').addProcessLifecycle({
      id: 'bad',
      install: () => {
        throw new Error('broken');
      },
    });
    registrar.forPlugin('good').addProcessLifecycle({ id: 'good', install: () => off });
    const failed: string[] = [];
    const installed = await installKernelPluginProcess(
      registrar,
      { process: processContext, adapters: {} },
      {
        onFailure: ({ pluginId }) => {
          failed.push(pluginId);
          registrar.disposePlugin(pluginId);
        },
      },
    );
    expect(failed).toEqual(['bad']);
    await installed.dispose();
    expect(off).toHaveBeenCalledOnce();
  });
  it('只安装 process 贡献，按逆序释放且幂等', async () => {
    const registrar = createKernelPluginRegistry();
    const calls: string[] = [];
    const plugin = registrar.forPlugin('clock');
    plugin.addProcessLifecycle({
      id: 'first',
      install: () => () => {
        calls.push('dispose:first');
      },
    });
    plugin.addProcessLifecycle({
      id: 'second',
      install: async () => ({
        dispose: () => {
          calls.push('dispose:second');
        },
      }),
    });
    const context: KernelPluginProcessContext = {
      process: processContext,
      adapters: Object.freeze({}),
    };

    const installed = await installKernelPluginProcess(registrar, context);
    await installed.dispose();
    await installed.dispose();

    expect(calls).toEqual(['dispose:second', 'dispose:first']);
  });

  it('中途安装失败时原子回滚已经安装的贡献', async () => {
    const registrar = createKernelPluginRegistry();
    const dispose = vi.fn();
    const plugin = registrar.forPlugin('clock');
    plugin.addProcessLifecycle({ id: 'first', install: () => dispose });
    plugin.addProcessLifecycle({
      id: 'broken',
      install: () => {
        throw new Error('boom');
      },
    });

    await expect(
      installKernelPluginProcess(registrar, {
        process: processContext,
        adapters: Object.freeze({}),
      }),
    ).rejects.toThrow('boom');
    expect(dispose).toHaveBeenCalledOnce();
  });
});

describe('运行级贡献安装', () => {
  it('把组合根提供的领域无关服务递给贡献，并合并其运行补丁', async () => {
    const registrar = createKernelPluginRegistry();
    registrar.forPlugin('clock').addRuntimeContext({
      id: 'clock.runtime',
      contribute: ({ services }) => ({
        promptFlags: { daemonRunning: services.daemonHealth().state === 'running' },
        runtimeWritableRoots: ['/plugin-runtime'],
        extraWritableRoots: ['/plugin-output'],
        expert: { toolNames: ['Read'] },
      }),
    });
    const initial = {
      modelName: 'model',
      deploymentMode: 'workspace-write',
      requiredEnforcement: 'best-effort',
      promptContext: { flags: { existing: true } },
      runtimeWritableRoots: ['/existing-runtime'],
      extraWritableRoots: ['/existing-output'],
      expert: { toolNames: ['Old'] },
    } as unknown as AgentConfig;

    const config = await applyKernelPluginRuntimeContexts(
      registrar.runtimeContexts,
      {} as RunContext,
      initial,
      {
        daemonHealth: () => ({
          state: 'running',
          reason: 'healthy',
          supervision: 'platform',
          lastScheduledEpochMs: 1,
          pid: 1,
        }),
      },
    );

    expect(config.promptContext?.flags).toEqual({ existing: true, daemonRunning: true });
    expect(config.runtimeWritableRoots).toEqual(['/existing-runtime', '/plugin-runtime']);
    expect(config.extraWritableRoots).toEqual(['/existing-output', '/plugin-output']);
    expect(config.expert).toEqual({ toolNames: ['Read'] });
  });
});

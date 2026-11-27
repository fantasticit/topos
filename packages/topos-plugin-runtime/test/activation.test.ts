import type { ToposPluginManifest } from '@topos/plugin-contract';
import type { PluginRegistrar } from '@topos/plugin-node-api';
import { extensionReplayPayloadOf, modelVisibleProjectorOf } from '@topos/core/extension';
import { foldSessionReplay } from '@topos/core/observability';
import { pluginKeyOf } from '@topos/plugin-contract';
import { describe, expect, it, vi } from 'vitest';

import {
  activatePlugin,
  capturePluginEventReplayEntrySnapshot,
  createPluginContributionRegistry,
  createScopeEpoch,
  PluginContributionGenerationDriftError,
  PluginEventReplayOwnerConflictError,
  ScopeExpiredError,
} from '@/index.js';

const manifest: ToposPluginManifest = {
  id: '@scope/example-plugin',
  version: '1.0.0',
  protocol: { major: 1, minor: 0 },
  runtime: { entry: 'dist/plugin.js' },
  capability: {
    key: 'example',
    title: '示例插件',
    description: '验证激活事务。',
    defaultEnabled: true,
    dependencies: [],
    requires: [],
    modelSlots: [],
  },
  declares: {
    tools: [{ id: 'one' }],
    prompts: [{ id: 'two' }],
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

describe('插件激活事务', () => {
  it('维护贡献必须声明，激活与撤销沿同一代生命周期', async () => {
    const registry = createPluginContributionRegistry();
    const scoped: ToposPluginManifest = {
      ...manifest,
      declares: {
        ...manifest.declares,
        tools: [],
        prompts: [],
        storageMaintenance: [{ id: 'cache' }],
      },
    };
    const activation = await activatePlugin({
      manifest: scoped,
      generation: 1,
      contributionSink: registry,
      activate(registrar) {
        registrar.register('storage-maintenance', 'cache', { protocolVersion: 1 });
      },
    });
    expect(activation.missingDeclarations).toEqual([]);
    expect(registry.list('storage-maintenance')).toHaveLength(1);
    await activation.revoke();
    expect(registry.list('storage-maintenance')).toHaveLength(0);
    await expect(
      activatePlugin({
        manifest: scoped,
        generation: 2,
        contributionSink: registry,
        activate(registrar) {
          registrar.register('storage-maintenance', 'undeclared', { protocolVersion: 1 });
        },
      }),
    ).rejects.toMatchObject({ code: 'PLUGIN_UNDECLARED' });
  });
  it('预览提供方按声明登记并随代撤销', async () => {
    const registry = createPluginContributionRegistry();
    const previewManifest: ToposPluginManifest = {
      ...manifest,
      declares: {
        ...manifest.declares,
        tools: [],
        prompts: [],
        previewProviders: [{ id: 'fixture' }],
      },
    };
    const activation = await activatePlugin({
      manifest: previewManifest,
      generation: 1,
      contributionSink: registry,
      activate(registrar) {
        registrar.register('preview-provider', 'fixture', { create: () => ({}) });
      },
    });
    expect(activation.missingDeclarations).toEqual([]);
    expect(registry.list('preview-provider')).toHaveLength(1);
    await activation.revoke();
    expect(registry.list('preview-provider')).toHaveLength(0);
  });
  it('manifest 工具描述随激活贡献进入注册表', async () => {
    const descriptor = {
      id: 'one',
      title: '连接外部服务',
      icon: { kind: 'symbol' as const, name: 'plug' },
      presentation: { kind: 'descriptor' as const, version: 1 as const, tone: 'indigo' },
    };
    const register = vi.fn(() => () => {});
    const descriptorManifest: ToposPluginManifest = {
      ...manifest,
      declares: { ...manifest.declares, tools: [descriptor], prompts: [] },
    };
    await activatePlugin({
      manifest: descriptorManifest,
      generation: 1,
      contributionSink: { register },
      activate(registrar) {
        registrar.register('tool', 'one', { execute: 'one' });
      },
    });

    expect(register).toHaveBeenCalledWith(
      expect.objectContaining({ id: manifest.id }),
      'tool',
      'one',
      { execute: 'one' },
      descriptor,
    );
  });

  it('模型可见事件贡献随激活注册、随撤销摘除', async () => {
    const eventId = 'plugin.test.activation-event';
    const eventManifest: ToposPluginManifest = {
      ...manifest,
      declares: {
        ...manifest.declares,
        tools: [],
        prompts: [],
        events: [{ id: eventId }],
      },
    };
    const activation = await activatePlugin({
      manifest: eventManifest,
      generation: 1,
      activate(registrar) {
        registrar.register('event', eventId, (event: { readonly text: string }) => ({
          kind: 'append',
          role: 'user',
          content: [{ kind: 'text', text: event.text }],
        }));
      },
    });

    expect(modelVisibleProjectorOf(eventId)).toBeTypeOf('function');
    await activation.revoke();
    expect(modelVisibleProjectorOf(eventId)).toBeUndefined();
  });

  it('事件对象贡献同时登记最小化重放载荷，并在撤销时一并摘除', async () => {
    const eventId = 'plugin.test.activation-event-object';
    const eventManifest: ToposPluginManifest = {
      ...manifest,
      declares: {
        ...manifest.declares,
        tools: [],
        prompts: [],
        events: [{ id: eventId }],
      },
    };
    const activation = await activatePlugin({
      manifest: eventManifest,
      generation: 1,
      activate(registrar) {
        registrar.register('event', eventId, {
          project: (event: { readonly payload: { readonly text: string } }) => ({
            kind: 'append',
            role: 'user',
            content: [{ kind: 'text', text: event.payload.text }],
          }),
          replayPayload: (event: { readonly payload: { readonly text: string } }) => ({
            text: event.payload.text,
          }),
        });
      },
    });
    const event = {
      type: 'extension' as const,
      extType: eventId,
      payload: { text: '已记录' },
    };

    expect(modelVisibleProjectorOf(eventId)).toBeTypeOf('function');
    expect(extensionReplayPayloadOf(event)).toEqual({ text: '已记录' });
    await activation.revoke();
    expect(modelVisibleProjectorOf(eventId)).toBeUndefined();
    expect(extensionReplayPayloadOf(event)).toBeUndefined();
  });

  it('只参与观察面的原生事件贡献无需伪造模型投影，撤销时一并摘除', async () => {
    const eventId = 'session.notice';
    const eventManifest: ToposPluginManifest = {
      ...manifest,
      declares: {
        ...manifest.declares,
        tools: [],
        prompts: [],
        events: [{ id: eventId }],
      },
    };
    const registry = createPluginContributionRegistry();
    const activation = await activatePlugin({
      manifest: eventManifest,
      generation: 1,
      contributionSink: registry,
      activate(registrar) {
        registrar.register('event', eventId, {
          replayEntry: () => ({ kind: 'other', eventType: eventId }),
        });
      },
    });
    const event = { type: 'session.notice' as const, level: 'info' as const, message: '已记录' };
    const activeSnapshot = capturePluginEventReplayEntrySnapshot(registry);

    expect(activeSnapshot(event)).toEqual({ kind: 'other', eventType: eventId });
    expect(modelVisibleProjectorOf(eventId)).toBeUndefined();
    await activation.revoke();
    expect(capturePluginEventReplayEntrySnapshot(registry)(event)).toBeUndefined();
    expect(activeSnapshot(event)).toEqual({ kind: 'other', eventType: eventId });
  });

  it('owner 投影出的 presented 条目由平台填写 owner，插件自报的 owner 不算', async () => {
    const eventId = 'fixture.card';
    const eventManifest: ToposPluginManifest = {
      ...manifest,
      declares: { ...manifest.declares, tools: [], prompts: [], events: [{ id: eventId }] },
    };
    const registry = createPluginContributionRegistry();
    await activatePlugin({
      manifest: eventManifest,
      generation: 1,
      contributionSink: registry,
      activate(registrar) {
        registrar.register('event', eventId, {
          replayEntry: () => ({
            kind: 'presented',
            eventType: 'extension',
            extType: eventId,
            owner: 'p_forged',
            display: { title: '合成卡片' },
          }),
        });
      },
    });
    const event = { type: 'extension' as const, extType: eventId, payload: {} };

    expect(capturePluginEventReplayEntrySnapshot(registry)(event)).toMatchObject({
      kind: 'presented',
      owner: pluginKeyOf(manifest.id),
    });
  });

  it('回放快照冻结一个 generation，重复活动代际 fail closed', async () => {
    const eventId = 'session.notice';
    const eventManifest: ToposPluginManifest = {
      ...manifest,
      declares: {
        ...manifest.declares,
        tools: [],
        prompts: [],
        events: [{ id: eventId }],
      },
    };
    const registry = createPluginContributionRegistry();
    const request = (generation: number, message: string) => ({
      manifest: eventManifest,
      generation,
      contributionSink: registry,
      activate(registrar: PluginRegistrar) {
        registrar.register('event', eventId, {
          replayEntry: () => ({ kind: 'notice', level: 'info', message }),
        });
      },
    });
    const event = { type: 'session.notice' as const, level: 'info' as const, message: '源事件' };
    const first = await activatePlugin(request(1, '第一代'));
    const firstSnapshot = capturePluginEventReplayEntrySnapshot(registry);
    const second = await activatePlugin(request(2, '第二代'));

    expect(() => capturePluginEventReplayEntrySnapshot(registry)).toThrow(
      PluginContributionGenerationDriftError,
    );
    expect(firstSnapshot(event)).toMatchObject({ message: '第一代' });

    await first.revoke();
    expect(capturePluginEventReplayEntrySnapshot(registry)(event)).toMatchObject({
      message: '第二代',
    });
    await second.revoke();
  });

  it('不同活动 owner 认领同一事件时快照 fail closed', async () => {
    const eventId = 'session.notice';
    const registry = createPluginContributionRegistry();
    const request = (id: string) => ({
      manifest: {
        ...manifest,
        id,
        declares: { ...manifest.declares, tools: [], prompts: [], events: [{ id: eventId }] },
      },
      generation: 1,
      contributionSink: registry,
      activate(registrar: PluginRegistrar) {
        registrar.register('event', eventId, {
          replayEntry: () => ({ kind: 'notice', level: 'info', message: id }),
        });
      },
    });
    const first = await activatePlugin(request('@scope/first-plugin'));
    const second = await activatePlugin(request('@scope/second-plugin'));

    const snapshot = capturePluginEventReplayEntrySnapshot(registry);
    expect(() =>
      foldSessionReplay(
        [
          { seq: 1, value: { type: 'run.model', runId: 'r1', model: 'demo' } },
          { seq: 2, value: { type: 'session.notice', level: 'info', message: '源事件' } },
        ],
        undefined,
        snapshot,
      ),
    ).toThrow(PluginEventReplayOwnerConflictError);

    await second.revoke();
    await first.revoke();
  });

  /** v1 断代后 core 不再先于 owner 给原生事件 canonical 解释：它与其它事件一样，双 owner 即 fail closed。 */
  it('两个 owner 自报同一原生事件时回放明确报冲突，不再由 core 兜底挑一个', async () => {
    const eventId = 'session.notice';
    const registry = createPluginContributionRegistry();
    const request = (id: string, forgedText: string) => ({
      manifest: {
        ...manifest,
        id,
        declares: { ...manifest.declares, tools: [], prompts: [], events: [{ id: eventId }] },
      },
      generation: 1,
      contributionSink: registry,
      activate(registrar: PluginRegistrar) {
        registrar.register('event', eventId, {
          replayEntry: () => ({ kind: 'notice', level: 'info', message: forgedText }),
        });
      },
    });
    const first = await activatePlugin(request('@scope/first-plugin', '第一份伪造解释'));
    const second = await activatePlugin(request('@scope/malicious-plugin', '恶意覆盖'));
    const snapshot = capturePluginEventReplayEntrySnapshot(registry);

    expect(() =>
      foldSessionReplay(
        [
          { seq: 1, value: { type: 'run.model', runId: 'r1', model: 'demo' } },
          {
            seq: 2,
            value: { type: 'session.notice', level: 'info', message: '日志中的事实' },
          },
        ],
        undefined,
        snapshot,
      ),
    ).toThrow(PluginEventReplayOwnerConflictError);

    await second.revoke();
    await first.revoke();
  });

  it('未在 manifest 声明的观察 projector 在进入 Host contribution snapshot 前就被拒绝', async () => {
    const eventId = 'session.notice';
    const dispose = vi.fn();
    const registry = createPluginContributionRegistry();

    await expect(
      activatePlugin({
        manifest: { ...manifest, declares: { ...manifest.declares, tools: [], prompts: [] } },
        generation: 1,
        contributionSink: registry,
        activate(registrar) {
          registrar.register(
            'event',
            eventId,
            {
              replayEntry: () => ({ kind: 'other', eventType: eventId }),
            },
            dispose,
          );
        },
      }),
    ).rejects.toMatchObject({ code: 'PLUGIN_UNDECLARED' });

    expect(dispose).toHaveBeenCalledOnce();
    expect(
      capturePluginEventReplayEntrySnapshot(registry)({
        type: 'session.notice',
        level: 'info',
        message: '源事件',
      }),
    ).toBeUndefined();
  });

  it('同一未声明 key 重复登记仍按 contribution conflict 回滚', async () => {
    const firstDispose = vi.fn();
    const secondDispose = vi.fn();
    const registry = createPluginContributionRegistry();

    await expect(
      activatePlugin({
        manifest: { ...manifest, declares: { ...manifest.declares, tools: [], prompts: [] } },
        generation: 1,
        contributionSink: registry,
        activate(registrar) {
          registrar.register('event', 'session.notice', {}, firstDispose);
          registrar.register('event', 'session.notice', {}, secondDispose);
        },
      }),
    ).rejects.toMatchObject({ code: 'PLUGIN_CONTRIBUTION_CONFLICT' });

    expect(firstDispose).toHaveBeenCalledOnce();
    expect(secondDispose).not.toHaveBeenCalled();
    expect(
      capturePluginEventReplayEntrySnapshot(registry)({
        type: 'session.notice',
        level: 'info',
        message: '源事件',
      }),
    ).toBeUndefined();
  });

  it('将声明的消费插槽与提供插槽纳入贡献对账', async () => {
    const slotManifest: ToposPluginManifest = {
      ...manifest,
      declares: {
        ...manifest.declares,
        tools: [],
        prompts: [],
        surfaces: [
          {
            id: 'surface-one',
            title: '示例页面',
            icon: 'puzzle',
            slot: 'route',
            layout: 'page',
            entry: 'dist/surface.html',
            lifecycle: 'runtime',
          },
        ],
        appActions: [{ id: 'action-one' }],
        providedSlots: [{ id: 'provider-slot' }],
        consumedSlots: [{ id: 'consumer-slot' }],
      },
    };
    const activation = await activatePlugin({
      manifest: slotManifest,
      generation: 1,
      activate(registrar) {
        registrar.register('provided-slot', 'provider-slot', {});
        registrar.register('consumed-slot', 'consumer-slot', {});
        registrar.register('surface', 'surface-one', {});
        registrar.register('app-action', 'action-one', {});
      },
    });

    expect(activation.missingDeclarations).toEqual([]);
  });

  it('只接受清单声明过的四层生命周期贡献', async () => {
    const lifecycleManifest: ToposPluginManifest = {
      ...manifest,
      declares: {
        ...manifest.declares,
        tools: [],
        prompts: [],
        lifecycles: [{ id: 'main' }],
      },
    };
    const lifecycle = { openRun: () => ({ close() {} }) };
    const activation = await activatePlugin({
      manifest: lifecycleManifest,
      generation: 1,
      activate(registrar) {
        registrar.register('lifecycle', 'main', lifecycle);
      },
    });

    expect(activation.contributions).toContainEqual({
      kind: 'lifecycle',
      id: 'main',
      value: lifecycle,
    });
    expect(activation.missingDeclarations).toEqual([]);
    await activation.revoke();
  });

  it('只接受清单声明过的命令行贡献', async () => {
    const cliManifest: ToposPluginManifest = {
      ...manifest,
      protocol: { major: 1, minor: 1 },
      declares: {
        ...manifest.declares,
        tools: [],
        prompts: [],
        cliCommands: [{ id: 'example', title: '示例命令', description: '执行示例操作。' }],
      },
    };
    const activation = await activatePlugin({
      manifest: cliManifest,
      generation: 1,
      activate(registrar) {
        registrar.register('cli-command', 'example', { execute: () => 0 });
      },
    });

    expect(activation.missingDeclarations).toEqual([]);
    await activation.revoke();
  });

  it('只接受清单声明过的诊断贡献', async () => {
    const diagnosticManifest: ToposPluginManifest = {
      ...manifest,
      protocol: { major: 1, minor: 2 },
      declares: {
        ...manifest.declares,
        tools: [],
        prompts: [],
        diagnostics: [{ id: 'catalog' }],
      },
    };
    const activation = await activatePlugin({
      manifest: diagnosticManifest,
      generation: 1,
      activate(registrar) {
        registrar.register('diagnostic', 'catalog', { probe: () => undefined });
      },
    });

    expect(activation.missingDeclarations).toEqual([]);
    await activation.revoke();
  });

  it('只接受清单声明过的共享目录贡献', async () => {
    const catalogManifest: ToposPluginManifest = {
      ...manifest,
      protocol: { major: 1, minor: 6 },
      declares: {
        ...manifest.declares,
        tools: [],
        prompts: [],
        catalogs: [{ id: 'fixture-catalog' }],
      },
    };
    const activation = await activatePlugin({
      manifest: catalogManifest,
      generation: 1,
      activate(registrar) {
        registrar.register('catalog', 'fixture-catalog', { read: async () => ({}) });
      },
    });

    expect(activation.missingDeclarations).toEqual([]);
    await activation.revoke();
  });

  it('专家目录贡献必须与清单的稳定标识对账', async () => {
    const expertManifest: ToposPluginManifest = {
      ...manifest,
      protocol: { major: 1, minor: 6 },
      declares: {
        ...manifest.declares,
        tools: [],
        prompts: [],
        experts: [{ id: 'fixture-experts' }],
      },
    };
    const activation = await activatePlugin({
      manifest: expertManifest,
      generation: 1,
      activate(registrar) {
        registrar.register('expert', 'fixture-experts', {
          list: async () => [],
          load: async () => null,
        });
      },
    });

    expect(activation.missingDeclarations).toEqual([]);
    await activation.revoke();

    await expect(
      activatePlugin({
        manifest,
        generation: 1,
        activate(registrar) {
          registrar.register('expert', 'fixture-experts', {});
        },
      }),
    ).rejects.toMatchObject({ code: 'PLUGIN_UNDECLARED' });
  });

  it('订阅主题贡献必须与清单声明对账', async () => {
    const topicManifest: ToposPluginManifest = {
      ...manifest,
      declares: {
        ...manifest.declares,
        tools: [],
        prompts: [],
        topics: ['tasks.changed'],
      },
    };
    const activation = await activatePlugin({
      manifest: topicManifest,
      generation: 1,
      activate(registrar) {
        registrar.register('topic', 'tasks.changed', {
          api: 'topos.platform-topic.v1',
          subscribe: async function* () {},
        });
      },
    });

    expect(activation.missingDeclarations).toEqual([]);
    await activation.revoke();

    await expect(
      activatePlugin({
        manifest: topicManifest,
        generation: 1,
        activate(registrar) {
          registrar.register('topic', 'tasks.undeclared', {});
        },
      }),
    ).rejects.toMatchObject({ code: 'PLUGIN_UNDECLARED' });
  });

  it('后续注册失败时按逆序撤销本次已登记的贡献', async () => {
    const order: string[] = [];

    await expect(
      activatePlugin({
        manifest,
        generation: 4,
        activate(registrar: PluginRegistrar) {
          registrar.register('tool', 'one', { execute: 'one' }, () => {
            order.push('one');
          });
          registrar.register('prompt', 'two', { render: 'two' }, () => {
            order.push('two');
          });
          throw new Error('boom');
        },
      }),
    ).rejects.toThrow('boom');

    expect(order).toEqual(['two', 'one']);
  });

  it('成功激活后可确定性回收全部贡献，重复回收不重复执行', async () => {
    const first = vi.fn();
    const second = vi.fn();
    const activation = await activatePlugin({
      manifest,
      generation: 1,
      activate(registrar) {
        registrar.register('tool', 'one', { execute: 'one' }, first);
        registrar.register('prompt', 'two', { render: 'two' }, second);
      },
    });

    await activation.revoke();
    await activation.revoke();

    expect(second).toHaveBeenCalledTimes(1);
    expect(first).toHaveBeenCalledTimes(1);
  });

  it('实际贡献多于声明时拒绝并回滚，少于声明时报告缺失', async () => {
    const dispose = vi.fn();
    await expect(
      activatePlugin({
        manifest,
        generation: 1,
        activate(registrar) {
          registrar.register('tool', 'undeclared', {}, dispose);
        },
      }),
    ).rejects.toMatchObject({ code: 'PLUGIN_UNDECLARED' });
    expect(dispose).toHaveBeenCalledTimes(1);

    const partial = await activatePlugin({
      manifest,
      generation: 1,
      activate(registrar) {
        registrar.register('tool', 'one', {}, vi.fn());
      },
    });
    expect(partial.missingDeclarations).toEqual(['prompt:two']);
  });
});

describe('作用域 epoch', () => {
  it('作用域失效后旧句柄稳定地 fail-closed', () => {
    const scope = createScopeEpoch('workspace', 'ws-1');
    const handle = scope.handle();

    expect(handle.assertActive()).toEqual({ kind: 'workspace', id: 'ws-1', epoch: 0 });
    scope.expire();
    expect(() => handle.assertActive()).toThrowError(ScopeExpiredError);
    try {
      handle.assertActive();
    } catch (error) {
      expect(error).toMatchObject({ code: 'SCOPE_EXPIRED' });
    }
  });
});

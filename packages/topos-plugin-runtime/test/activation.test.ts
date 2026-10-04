import type { ToposPluginManifest } from '@topos/plugin-contract';
import type { PluginRegistrar } from '@topos/plugin-node-api';
import { extensionReplayPayloadOf, modelVisibleProjectorOf } from '@topos/core/extension';
import { describe, expect, it, vi } from 'vitest';

import { activatePlugin, createScopeEpoch, ScopeExpiredError } from '@/index.js';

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

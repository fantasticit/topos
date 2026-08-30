import { createKernelPluginRegistry, createKernelPluginScopeManager } from '@topos/core';
import { describe, expect, it } from 'vitest';
import { createAgentRunBody, openProcess } from '@/commands/runtime';
import { fakeModel, makeHome, saysTurn } from '../fixtures/agent-home.js';

describe('CLI 插件作用域接线', () => {
  it('运行贡献使用真实run作用域，异步清理完成后才释放run', async () => {
    const home = makeHome();
    const process = openProcess({
      home: home.home,
      homedir: home.home,
      env: home.env(),
      modelTransport: fakeModel([saysTurn('完成')]),
    });
    const registry = createKernelPluginRegistry();
    const scopes = createKernelPluginScopeManager(registry);
    registry
      .forPlugin('fixture')
      .addScopedService({ key: 'fixture.run', scope: 'run', create: (context) => context });
    const order: string[] = [];
    let release: (() => void) | undefined;
    const barrier = new Promise<void>((resolve) => {
      release = resolve;
    });
    let disposing: (() => void) | undefined;
    const entered = new Promise<void>((resolve) => {
      disposing = resolve;
    });
    registry.forPlugin('fixture').addRuntimeContext({
      id: 'fixture.runtime',
      async contribute({ run, services }) {
        expect(await services.scope?.resolve('fixture.run')).toBe(run);
        services.onDispose?.(async () => {
          order.push('disposing');
          disposing?.();
          await barrier;
          order.push('disposed');
        });
        return {};
      },
    });
    try {
      const running = createAgentRunBody({
        runtime: process,
        userId: 'local',
        workspaceId: 'default',
        sessionId: 's',
        runId: 'r',
        modelName: 'test-model',
        prompt: '完成任务',
        sandboxMode: 'workspace-write',
        requiredEnforcement: 'partial',
        env: home.env(),
        pluginScopes: scopes,
        pluginRuntimeContexts: registry.runtimeContexts,
        observeRun: (phase) => {
          if (phase === 'released') {
            order.push('released');
          }
        },
      })({
        emit: () => undefined,
        ask: async () => ({ type: 'input', outcome: 'cancelled' }),
        signal: new AbortController().signal,
      });
      await Promise.race([
        entered,
        running.then(() => {
          throw new Error('运行未进入插件异步清理。');
        }),
      ]);
      expect(order).toEqual(['disposing']);
      release?.();
      await running;
      expect(order).toEqual(['disposing', 'disposed', 'released']);
    } finally {
      release?.();
      await scopes.dispose();
      registry.dispose();
      process.dispose();
      await home.cleanup();
    }
  });
});

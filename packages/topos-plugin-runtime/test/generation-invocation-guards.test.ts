import type { Tool, ToolExtension } from '@topos/core';
import type { AgentExtension, RunInterceptor } from '@topos/core/extension';
import {
  agentExtensionContribution,
  runInterceptorContribution,
  toolExtensionContribution,
} from '@topos/plugin-node-api';
import { describe, expect, it } from 'vitest';

import {
  capturePluginContributionGenerationSnapshot,
  createPluginContributionRegistry,
  materializeAgentContributions,
} from '@/index.js';

const PLUGIN = { id: '@fixture/guarded', version: '1.0.0', generation: 1 } as const;

function deferred(): { readonly promise: Promise<void>; readonly resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function fixtureTool(name: string, execute: Tool['execute']): Tool {
  return {
    name,
    description: name,
    inputSchema: {} as Tool['inputSchema'],
    execute,
  };
}

describe('插件 contribution generation 调用期守卫', () => {
  it('收窄出来的工具同样受世代守卫与所有者盖章，不绕过包装', async () => {
    const registry = createPluginContributionRegistry();
    let executed = 0;
    const narrowable = (aliases: readonly string[]): Tool => ({
      ...fixtureTool('gateway', async () => {
        executed += 1;
        return { ok: true } as never;
      }),
      whitelistAliases: aliases,
      narrowTo: (hit) => narrowable(hit),
    });
    registry.register(
      PLUGIN,
      'tool',
      'gateway',
      toolExtensionContribution(() => [narrowable(['alpha', 'beta'])]),
    );
    const snapshot = capturePluginContributionGenerationSnapshot(registry, new Set([PLUGIN.id]));
    const tool = materializeAgentContributions(snapshot.registry).toolExtensions[0]?.(
      {} as never,
    )[0];
    const narrowed = tool?.narrowTo?.(['alpha']);

    expect(narrowed?.whitelistAliases).toEqual(['alpha']);
    expect(narrowed?.owner).toBe(PLUGIN.id);
    await registry.drain(PLUGIN);
    await expect(narrowed?.execute({}, {} as never)).rejects.toMatchObject({
      code: 'PLUGIN_CONTRIBUTION_GENERATION_DRIFT',
    });
    expect(executed).toBe(0);
  });

  it('drain 不翻转已开始工具的成功结果，但拒绝下一次旧 generation 调用', async () => {
    const registry = createPluginContributionRegistry();
    const entered = deferred();
    const finish = deferred();
    let writes = 0;
    const extension: ToolExtension = () => [
      fixtureTool('write', async () => {
        writes += 1;
        entered.resolve();
        await finish.promise;
        return { ok: true } as never;
      }),
    ];
    registry.register(PLUGIN, 'tool', 'write', toolExtensionContribution(extension));
    const snapshot = capturePluginContributionGenerationSnapshot(registry, new Set([PLUGIN.id]));
    const projected = materializeAgentContributions(snapshot.registry);
    const tool = projected.toolExtensions[0]?.({} as never)[0];

    const running = tool?.execute({}, {} as never);
    await entered.promise;
    const draining = registry.drain(PLUGIN);
    finish.resolve();

    await expect(running).resolves.toEqual({ ok: true });
    expect(writes).toBe(1);
    await expect(tool?.execute({}, {} as never)).rejects.toMatchObject({
      code: 'PLUGIN_CONTRIBUTION_GENERATION_DRIFT',
    });
    expect(writes).toBe(1);
    await draining;
  });

  it('generation 失效后仍执行 installation settle，但拒绝其旧工具', async () => {
    const registry = createPluginContributionRegistry();
    let settled = 0;
    let executed = 0;
    const extension: AgentExtension = () => ({
      tools: [
        fixtureTool('agent-write', async () => {
          executed += 1;
          return {} as never;
        }),
      ],
      async settle() {
        settled += 1;
      },
    });
    const contribution = agentExtensionContribution(extension);
    registry.register(PLUGIN, 'tool', 'agent-write', contribution, { id: 'agent-write' });
    registry.register(PLUGIN, 'interceptor', 'agent', contribution);
    const snapshot = capturePluginContributionGenerationSnapshot(registry, new Set([PLUGIN.id]));
    const projected = materializeAgentContributions(snapshot.registry);
    const installed = projected.agentExtensions[0]?.({} as never);

    await registry.drain(PLUGIN);

    await installed?.settle?.();
    expect(settled).toBe(1);
    await expect(installed?.tools?.[0]?.execute({}, {} as never)).rejects.toMatchObject({
      code: 'PLUGIN_CONTRIBUTION_GENERATION_DRIFT',
    });
    expect(executed).toBe(0);
  });

  it('同 owner 新 generation 并存时旧回调拒绝串代', async () => {
    const registry = createPluginContributionRegistry();
    let executed = 0;
    registry.register(
      PLUGIN,
      'tool',
      'write',
      toolExtensionContribution(() => [
        fixtureTool('write', async () => {
          executed += 1;
          return {} as never;
        }),
      ]),
    );
    const snapshot = capturePluginContributionGenerationSnapshot(registry, new Set([PLUGIN.id]));
    const tool = materializeAgentContributions(snapshot.registry).toolExtensions[0]?.(
      {} as never,
    )[0];
    registry.register(
      { ...PLUGIN, generation: 2 },
      'tool',
      'write',
      toolExtensionContribution(() => []),
    );

    await expect(tool?.execute({}, {} as never)).rejects.toMatchObject({
      code: 'PLUGIN_CONTRIBUTION_GENERATION_DRIFT',
    });
    expect(executed).toBe(0);
  });

  it('interceptor attach 后 owner drain 会立即幂等摘除已注册回调', async () => {
    const registry = createPluginContributionRegistry();
    let handler: (() => void) | undefined;
    let effects = 0;
    let disposals = 0;
    const interceptor: RunInterceptor = {
      id: 'guarded',
      order: 100,
      attach() {
        handler = () => {
          effects += 1;
        };
        const dispose = () => {
          disposals += 1;
          handler = undefined;
        };
        Object.defineProperty(dispose, 'disposed', { get: () => handler === undefined });
        return dispose as ReturnType<RunInterceptor['attach']>;
      },
    };
    registry.register(PLUGIN, 'interceptor', 'guarded', runInterceptorContribution(interceptor));
    const snapshot = capturePluginContributionGenerationSnapshot(registry, new Set([PLUGIN.id]));
    const projected = materializeAgentContributions(snapshot.registry);
    const dispose = projected.runInterceptors[0]?.attach({} as never);

    await registry.drain(PLUGIN);
    handler?.();
    dispose?.();

    expect(effects).toBe(0);
    expect(disposals).toBe(1);
  });
});

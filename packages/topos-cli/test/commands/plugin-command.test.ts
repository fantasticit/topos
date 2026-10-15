import type { ProcessContext } from '@topos/core';
import type {
  PluginDataScopeHandle,
  PluginProcessAccessProvider,
  PluginProcessLaunch,
} from '@topos/plugin-node-api';
import { createPluginContributionRegistry } from '@topos/plugin-runtime';
import { describe, expect, it, vi } from 'vitest';

import { dispatchPluginCliCommand } from '@/commands/plugin-command.js';
import { captureCliPluginGeneration } from '@/commands/plugin-generation.js';

const plugin = { id: '@fixture/example', version: '1.0.0', generation: 1 };
const context = {
  io: { out: vi.fn(), err: vi.fn() },
  env: {},
  runtime: {} as ProcessContext,
  userId: 'user',
  workspaceId: 'workspace',
  now: () => 1,
  isProcessAlive: () => true,
};

const launch: PluginProcessLaunch = {
  requestId: 'probe',
  executableId: 'tool',
  args: [],
  inheritEnvKeys: [],
  cwdKind: 'user-home',
  network: false,
  gui: false,
  signals: ['terminate'],
  readyDeadlineMs: 1_000,
  health: 'process',
  restart: { maxAttempts: 0, windowMs: 60_000 },
  stdout: () => undefined,
  stderr: () => undefined,
};

describe('插件顶层命令分派', () => {
  it('未知命令不截获，继续交给平台参数解析器', () => {
    expect(
      dispatchPluginCliCommand(['unknown'], captureCliPluginGeneration(undefined), context),
    ).toBeUndefined();
  });

  it('只把命令名之后的参数交给拥有者，并原样返回退出码', async () => {
    const registry = createPluginContributionRegistry();
    const execute = vi.fn(() => 7);
    registry.register(plugin, 'cli-command', 'example', { execute });

    await expect(
      dispatchPluginCliCommand(
        ['example', 'one', 'two'],
        captureCliPluginGeneration(registry),
        context,
      ),
    ).resolves.toBe(7);
    expect(execute).toHaveBeenCalledWith(expect.objectContaining({ argv: ['one', 'two'] }));
  });

  it('每轮工作目录的进程附件只按命令的 exact owner 签发；不提供签发器时命令拿不到它', async () => {
    const registry = createPluginContributionRegistry();
    const seen: unknown[] = [];
    registry.register(plugin, 'cli-command', 'example', {
      execute: (invocation: { processRuns?: unknown }) => {
        seen.push(invocation.processRuns);
        return 0;
      },
    });
    const provider = { open: vi.fn() };
    const processRunsFor = vi.fn(() => provider);

    await dispatchPluginCliCommand(['example'], captureCliPluginGeneration(registry), context, {
      processRunsFor,
    });
    await dispatchPluginCliCommand(['example'], captureCliPluginGeneration(registry), context);

    expect(processRunsFor.mock.calls).toEqual([[plugin]]);
    expect(seen).toEqual([provider, undefined]);
  });

  it('缺省 ceiling/grant 为空时，插件命令拿到的 process access 始终拒绝', async () => {
    const registry = createPluginContributionRegistry();
    registry.register(plugin, 'cli-command', 'example', {
      execute: async (invocation: {
        processes?: { launch(input: PluginProcessLaunch): unknown };
      }) => {
        await invocation.processes?.launch(launch);
        return 7;
      },
    });

    await expect(
      dispatchPluginCliCommand(['example'], captureCliPluginGeneration(registry), context),
    ).rejects.toThrow('默认拒绝');
  });

  it('注入的通用 provider 绑定 exact owner 与 invocation scope，命令结束立即失效', async () => {
    const registry = createPluginContributionRegistry();
    let capturedScope: PluginDataScopeHandle | undefined;
    let capturedIdentity: ReturnType<PluginDataScopeHandle['assertActive']> | undefined;
    const provider: PluginProcessAccessProvider = {
      access(owner, scope) {
        expect(owner).toEqual(plugin);
        capturedScope = scope;
        capturedIdentity = scope.assertActive();
        return {
          launch: async () => {
            throw new Error('本用例不应启动 backend');
          },
        };
      },
    };
    registry.register(plugin, 'cli-command', 'example', { execute: () => 7 });

    await expect(
      dispatchPluginCliCommand(['example'], captureCliPluginGeneration(registry), context, {
        processAccessProvider: provider,
      }),
    ).resolves.toBe(7);
    expect(capturedIdentity).toMatchObject({ plugin, kind: 'run' });
    expect(() => capturedScope?.assertActive()).toThrow('已失效');
  });
  it('所属插件代排空时中止在途命令并等它结束；之后兑现的退出码报告为结果未知', async () => {
    const registry = createPluginContributionRegistry();
    let release!: (code: number) => void;
    let observed: AbortSignal | undefined;
    registry.register(plugin, 'cli-command', 'example', {
      execute: (invocation: { readonly signal?: AbortSignal }) => {
        observed = invocation.signal;
        return new Promise<number>((resolve) => {
          release = resolve;
        });
      },
    });
    const generation = captureCliPluginGeneration(registry);
    const running = dispatchPluginCliCommand(['example'], generation, context)!.then(
      () => undefined,
      (error: unknown) => (error as { readonly code?: string }).code,
    );
    await vi.waitFor(() => expect(observed).toBeDefined());

    let drained = false;
    const draining = registry.drain(plugin).then(() => {
      drained = true;
    });
    expect(observed?.aborted).toBe(true);
    await new Promise<void>((resolve) => {
      setImmediate(resolve);
    });
    expect(drained).toBe(false);

    release(0);
    await draining;
    await expect(running).resolves.toBe('PLUGIN_CONTROL_OUTCOME_UNKNOWN');
  });
});

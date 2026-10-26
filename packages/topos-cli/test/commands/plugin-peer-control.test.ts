/**
 * CLI 组合根的插件间 control 调用（G3 / U10，硬切 C3a 接上 G3 记的口子）。
 *
 * 平台授权（依赖声明、方法声明、换代）由 `createPluginPeerAccess` 判；本文件守的是 CLI
 * 这一侧真的把端口签给了命令与生命周期、真的经目标侧在途账本、需要用户作用域句柄的
 * control 在 CLI 里 fail-closed。
 */
import type { ProcessContext } from '@topos/core';
import { parseToposPluginManifest, type ToposPluginManifest } from '@topos/plugin-contract';
import type {
  PluginCliCommandContext,
  PluginControlContext,
  PluginIdentity,
} from '@topos/plugin-node-api';
import { createPluginContributionRegistry } from '@topos/plugin-runtime';
import { describe, expect, it, vi } from 'vitest';

import { dispatchPluginCliCommand } from '@/commands/plugin-command.js';
import { captureCliPluginGeneration } from '@/commands/plugin-generation.js';
import { cliPeerAccess } from '@/commands/plugin-peer-control.js';

const CALLER: PluginIdentity = { id: '@fixture/cli-caller', version: '1.0.0', generation: 1 };
const TARGET: PluginIdentity = { id: '@fixture/cli-target', version: '1.0.0', generation: 1 };
const runtime = { home: '/home/fixture' } as ProcessContext;

function manifestOf(
  id: string,
  options: { readonly dependsOn?: readonly string[]; readonly controls?: readonly string[] },
): ToposPluginManifest {
  return parseToposPluginManifest(
    JSON.stringify({
      name: id,
      version: '1.0.0',
      toposPlugin: {
        protocol: '1.1',
        runtime: { entry: 'dist/plugin.js' },
        capability: {
          key: id.replace(/\W/gu, '-'),
          title: id,
          description: id,
          defaultEnabled: true,
          dependencies: (options.dependsOn ?? []).map((dependency) => ({
            id: dependency,
            range: '^1.0.0',
            required: false,
          })),
          requires: [],
          modelSlots: [],
        },
        declares: {
          tools: [],
          prompts: [],
          controls: options.controls ?? [],
          cliCommands:
            id === CALLER.id ? [{ id: 'caller', title: '调用方', description: '调用方' }] : [],
          surfaces: [],
          appActions: [],
          events: [],
          interceptors: [],
          backgroundServices: [],
          providedSlots: [],
          consumedSlots: [],
        },
      },
    }),
  );
}

type Handle = (
  context: PluginControlContext,
  method: string,
  params: Record<string, unknown>,
) => Promise<unknown>;

async function fixture(
  options: {
    readonly dependsOn?: readonly string[];
    readonly dataScope?: 'user';
    readonly methods?: readonly unknown[];
    readonly handle?: Handle;
  } = {},
) {
  const registry = createPluginContributionRegistry();
  const handle = vi.fn<Handle>(
    options.handle ??
      (async (context, method, params) => ({ method, params, user: context.userId })),
  );
  registry.beginActivation(TARGET, manifestOf(TARGET.id, { controls: ['target.read'] }));
  registry.register(TARGET, 'control', 'target.read', {
    api: 'topos.platform-control.v1',
    methods: options.methods ?? ['target.read'],
    ...(options.dataScope === undefined ? {} : { dataScope: options.dataScope }),
    handle,
  });
  await registry.completeActivation(TARGET);
  const execute = vi.fn(async (context: PluginCliCommandContext) => {
    await context.peers?.call(TARGET.id, 'target.read', { n: 1 });
    return 0;
  });
  registry.beginActivation(
    CALLER,
    manifestOf(CALLER.id, { dependsOn: options.dependsOn ?? [TARGET.id] }),
  );
  registry.register(CALLER, 'cli-command', 'caller', { execute });
  await registry.completeActivation(CALLER);
  return { registry, handle, execute };
}

const context = {
  io: { out: vi.fn(), err: vi.fn() },
  env: {},
  runtime,
  userId: 'user-1',
  workspaceId: 'ws-1',
  now: () => 1,
  isProcessAlive: () => true,
};

async function codeOf(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise;
    return undefined;
  } catch (error) {
    return (error as { readonly code?: string }).code;
  }
}

describe('CLI 插件命令拿到的插件间调用端口', () => {
  it('按命令所属插件签发，经目标贡献执行，目标拿到 CLI 的通用运行资源', async () => {
    const { registry, handle } = await fixture();

    await expect(
      dispatchPluginCliCommand(['caller'], captureCliPluginGeneration(registry), context),
    ).resolves.toBe(0);
    expect(handle).toHaveBeenCalledOnce();
    const [targetContext, method, params] = handle.mock.calls[0]!;
    expect(method).toBe('target.read');
    expect(params).toEqual({ n: 1 });
    expect(targetContext).toMatchObject({ runtime, userId: 'user-1', workspaceId: 'ws-1' });
    expect(targetContext.signal).toBeInstanceOf(AbortSignal);
  });

  it('命令所属插件没声明依赖时 fail-closed，不进入目标代码', async () => {
    const { registry, handle } = await fixture({ dependsOn: [] });

    expect(
      await codeOf(
        dispatchPluginCliCommand(['caller'], captureCliPluginGeneration(registry), context) ??
          Promise.resolve(),
      ),
    ).toBe('PLUGIN_PEER_UNDECLARED');
    expect(handle).not.toHaveBeenCalled();
  });

  it('目标排空时中止在途调用，迟到的结果报告为结果未知——CLI 不绕过目标侧账本', async () => {
    let observed: AbortSignal | undefined;
    let release!: (value: unknown) => void;
    const { registry } = await fixture({
      handle: async (targetContext) => {
        observed = targetContext.signal;
        return new Promise((resolve) => {
          release = resolve;
        });
      },
    });
    const peers = cliPeerAccess({ registry, runtime, userId: 'user-1' }, CALLER);

    const calling = codeOf(peers.call(TARGET.id, 'target.read'));
    await vi.waitFor(() => expect(observed).toBeDefined());
    const draining = registry.drain(TARGET);
    expect(observed?.aborted).toBe(true);
    release('late');
    await draining;
    expect(await calling).toBe('PLUGIN_CONTROL_OUTCOME_UNKNOWN');
  });

  it('目标清单没声明的方法即使注册了贡献也拒绝', async () => {
    const { registry } = await fixture();
    const hidden = vi.fn(async () => 'leaked');
    registry.register(TARGET, 'control', 'target.hidden', {
      api: 'topos.platform-control.v1',
      methods: ['target.hidden'],
      handle: hidden,
    });
    const peers = cliPeerAccess({ registry, runtime, userId: 'user-1' }, CALLER);

    expect(await codeOf(peers.call(TARGET.id, 'target.hidden'))).toBe('PLUGIN_PEER_UNDECLARED');
    expect(hidden).not.toHaveBeenCalled();
  });

  it('不满足平台 control 契约的贡献在 CLI 里同样拒绝——判据与宿主共用同一份', async () => {
    // 账本直接写入、绕过激活期契约门：调用期这道防线不许是 CLI 自抄的宽松版。
    const { registry, handle } = await fixture({ methods: ['target.read', 42] });
    const peers = cliPeerAccess({ registry, runtime, userId: 'user-1' }, CALLER);

    expect(await codeOf(peers.call(TARGET.id, 'target.read'))).toBe('PLUGIN_CONTROL_UNAVAILABLE');
    expect(handle).not.toHaveBeenCalled();
  });

  it('贡献自己的 methods 不含所调方法时拒绝（CLI 追加的方法判据）', async () => {
    const { registry, handle } = await fixture({ methods: ['target.other'] });
    const peers = cliPeerAccess({ registry, runtime, userId: 'user-1' }, CALLER);

    expect(await codeOf(peers.call(TARGET.id, 'target.read'))).toBe('PLUGIN_CONTROL_UNAVAILABLE');
    expect(handle).not.toHaveBeenCalled();
  });

  it('需要用户作用域句柄的 control 在 CLI 里 fail-closed', async () => {
    const { registry, handle } = await fixture({ dataScope: 'user' });
    const peers = cliPeerAccess({ registry, runtime, userId: 'user-1' }, CALLER);

    expect(await codeOf(peers.call(TARGET.id, 'target.read'))).toBe('PLUGIN_CONTROL_UNAVAILABLE');
    expect(handle).not.toHaveBeenCalled();
  });
});

it('CLI目标上下文带实际调用方身份而不是请求参数中的身份', async () => {
  const { registry, handle } = await fixture();
  const peers = cliPeerAccess({ registry, runtime, userId: 'user-1' }, CALLER);
  await peers.call(TARGET.id, 'target.read', { peerCaller: TARGET });
  expect(handle.mock.calls[0]?.[0]).toMatchObject({ peerCaller: CALLER });
});

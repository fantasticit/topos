import type { RunContext } from '@topos/core';
import type {
  PluginDataScopeHandle,
  PluginDataScopeKind,
  PluginProcessRunAttachmentProvider,
  PluginScopeContext,
} from '@topos/plugin-node-api';
import { PLUGIN_PROCESS_RUN_ATTACHMENTS_CAPABILITY } from '@topos/plugin-node-api';
import { describe, expect, it, vi } from 'vitest';

import { createExternalPluginLifecycle } from '@/plugin-lifecycle.js';

function scope(kind: PluginDataScopeKind, id: string): PluginDataScopeHandle {
  return {
    assertActive: () => ({
      plugin: { id: '@topos/plugin-external-agent', version: '0.0.1', generation: 1 },
      kind,
      id,
      epoch: 1,
    }),
    onInvalidate: () => () => undefined,
  };
}

function context<K extends PluginDataScopeKind>(
  kind: K,
  current: PluginDataScopeHandle,
  parent?: PluginDataScopeHandle,
  capabilities: Readonly<Record<string, object>> = {},
): PluginScopeContext<K> {
  return {
    kind,
    scope: current,
    parent,
    platform: {
      kind,
      capability: <T extends object>(id: string) => capabilities[id] as T | undefined,
    },
    slots: {} as never,
  };
}

function run(userId: string, workspaceId: string, sessionId: string): RunContext {
  return {
    session: {
      sessionId,
      workspace: {
        userId,
        workspaceId,
        process: {},
        scope: { root: '/workspace' },
      },
    },
  } as unknown as RunContext;
}

describe('外部 Agent 插件生命周期', () => {
  it('control 只能用同一 user handle 取回同 generation 的已发布 runtime', async () => {
    const runtime = { ready: Promise.resolve(), close: vi.fn() };
    const facade = { listTasks: vi.fn() };
    const unpublish = vi.fn();
    const publish = vi.fn(() => unpublish);
    const lifecycle = createExternalPluginLifecycle({
      createOwnedRuntime: () => runtime as never,
      createHostFacade: () => facade as never,
    });
    const owner = scope('user', 'local');
    const anotherGeneration = scope('user', 'local');
    const resource = await lifecycle.contribution.openUser?.(
      context('user', owner, undefined, {
        'external-agent.runtime': { open: () => ({}) as never, publish },
      }),
    );

    expect(lifecycle.controlRuntimeFor(owner)).toBe(facade);
    expect(lifecycle.controlRuntimeFor(anotherGeneration)).toBeUndefined();
    expect(publish).toHaveBeenCalledWith(facade);

    await resource?.close();
    expect(lifecycle.controlRuntimeFor(owner)).toBeUndefined();
    expect(unpublish).toHaveBeenCalledTimes(1);
  });

  it('入库端口由本代的插件间调用端口构造，同一份交给组合根与宿主门面', async () => {
    const call = vi.fn(async () => ({ name: 'a.md', content: '' }));
    const open = vi.fn(() => ({}) as never);
    const createHostFacade = vi.fn((_runtime: unknown, files: unknown) => ({ files }) as never);
    const lifecycle = createExternalPluginLifecycle({
      createOwnedRuntime: () => ({ ready: Promise.resolve(), close: vi.fn() }) as never,
      createHostFacade,
    });
    const owner = scope('user', 'local');
    await lifecycle.contribution.openUser?.({
      ...context('user', owner, undefined, {
        'external-agent.runtime': { open, publish: vi.fn(() => vi.fn()) },
      }),
      peers: { call } as never,
    });

    const files = (
      open.mock.calls[0] as unknown as [
        { files: { fetchReference(input: Record<string, unknown>): Promise<unknown> } },
      ]
    )[0].files;
    expect(createHostFacade.mock.calls[0]?.[1]).toBe(files);
    await files.fetchReference({ workspaceId: 'w', id: 'a', maxBytes: 1 });
    expect(call).toHaveBeenCalledWith('@topos/plugin-artifact', 'library.fetch-reference', {
      workspaceId: 'w',
      id: 'a',
      maxBytes: 1,
    });
  });

  it('run lease 与 workspace/session 关闭只作用于 owner runtime 的对应作用域', async () => {
    const quiesce = vi.fn();
    const closeSession = vi.fn();
    const closeWorkspace = vi.fn();
    const close = vi.fn();
    const runtime = {
      ready: Promise.resolve(),
      quiesce,
      closeSession,
      closeWorkspace,
      close,
    };
    const createStandaloneRuntime = vi.fn(() => runtime as never);
    const lifecycle = createExternalPluginLifecycle({ createStandaloneRuntime });
    const user = scope('user', 'local');
    const workspace = scope('workspace', 'default');
    const session = scope('session', 'owner');
    const currentRun = run('local', 'default', 'owner');
    const processRuns = { open: vi.fn() } as unknown as PluginProcessRunAttachmentProvider;
    const forPlugin = vi.fn(() => processRuns);
    const userResource = await lifecycle.contribution.openUser?.(context('user', user));
    const workspaceResource = await lifecycle.contribution.openWorkspace?.(
      context('workspace', workspace, user),
    );
    const sessionResource = await lifecycle.contribution.openSession?.(
      context('session', session, workspace),
    );
    const runResource = await lifecycle.contribution.openRun?.(
      context('run', scope('run', 'run'), session, {
        'run.context': { current: () => currentRun },
        [PLUGIN_PROCESS_RUN_ATTACHMENTS_CAPABILITY]: { forPlugin },
      }),
    );

    expect(lifecycle.runtimeFor(currentRun)).toBeUndefined();
    await expect(lifecycle.ensureRuntime(currentRun, {})).resolves.toBe(runtime);
    expect(forPlugin).toHaveBeenCalledWith({
      id: '@topos/plugin-external-agent',
      version: '0.0.1',
      generation: 1,
    });
    expect(createStandaloneRuntime).toHaveBeenCalledWith(expect.objectContaining({ processRuns }));
    expect(lifecycle.runtimeFor(currentRun)).toBe(runtime);

    await userResource?.quiesce?.();
    await runResource?.close();
    expect(lifecycle.runtimeFor(currentRun)).toBeUndefined();
    await sessionResource?.close();
    await workspaceResource?.close();
    await userResource?.close();

    expect(quiesce).toHaveBeenCalledTimes(1);
    expect(closeSession).toHaveBeenCalledWith('default', 'owner');
    expect(closeWorkspace).toHaveBeenCalledWith('default');
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('CLI 两轮运行共用 user runtime，只有 user 关闭时才释放一次', async () => {
    const close = vi.fn();
    const runtime = { ready: Promise.resolve(), close };
    const createStandaloneRuntime = vi.fn(() => runtime as never);
    const lifecycle = createExternalPluginLifecycle({ createStandaloneRuntime });
    const user = scope('user', 'local');
    const workspace = scope('workspace', 'default');
    const session = scope('session', 'owner');
    const first = run('local', 'default', 'owner');
    const second = run('local', 'default', 'owner');
    const userResource = await lifecycle.contribution.openUser?.(context('user', user));
    await lifecycle.contribution.openWorkspace?.(context('workspace', workspace, user));
    await lifecycle.contribution.openSession?.(context('session', session, workspace));
    const firstResource = await lifecycle.contribution.openRun?.(
      context('run', scope('run', 'first'), session, {
        'run.context': { current: () => first },
      }),
    );
    const secondResource = await lifecycle.contribution.openRun?.(
      context('run', scope('run', 'second'), session, {
        'run.context': { current: () => second },
      }),
    );

    const firstRuntime = await lifecycle.ensureRuntime(first, { TOPOS_EXTERNAL_AGENT: '1' });
    const secondRuntime = await lifecycle.ensureRuntime(second, { TOPOS_EXTERNAL_AGENT: '1' });
    await firstResource?.close();
    await secondResource?.close();

    expect(firstRuntime).toBe(runtime);
    expect(secondRuntime).toBe(runtime);
    expect(createStandaloneRuntime).toHaveBeenCalledTimes(1);
    expect(close).not.toHaveBeenCalled();

    await userResource?.close();
    await userResource?.close();
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('user 关闭与 runtime 就绪交错时只关闭一次，迟到的 run 不得复活资源', async () => {
    let resolveReady!: () => void;
    const ready = new Promise<void>((resolve) => {
      resolveReady = resolve;
    });
    const close = vi.fn();
    const createStandaloneRuntime = vi.fn(() => ({ ready, close }) as never);
    const lifecycle = createExternalPluginLifecycle({ createStandaloneRuntime });
    const user = scope('user', 'local');
    const workspace = scope('workspace', 'default');
    const session = scope('session', 'owner');
    const currentRun = run('local', 'default', 'owner');
    const userResource = await lifecycle.contribution.openUser?.(context('user', user));
    await lifecycle.contribution.openWorkspace?.(context('workspace', workspace, user));
    await lifecycle.contribution.openSession?.(context('session', session, workspace));
    await lifecycle.contribution.openRun?.(
      context('run', scope('run', 'run'), session, {
        'run.context': { current: () => currentRun },
      }),
    );

    const opening = lifecycle.ensureRuntime(currentRun, {});
    const closing = userResource?.close();
    resolveReady();

    await expect(opening).rejects.toThrow();
    await closing;
    await expect(lifecycle.ensureRuntime(currentRun, {})).rejects.toThrow();
    expect(createStandaloneRuntime).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('standalone runtime 同步创建失败后清除 opening，下一次可重试', async () => {
    const createFailure = new Error('create failed');
    const runtime = { ready: Promise.resolve(), close: vi.fn() };
    const createStandaloneRuntime = vi
      .fn()
      .mockImplementationOnce(() => {
        throw createFailure;
      })
      .mockReturnValue(runtime as never);
    const lifecycle = createExternalPluginLifecycle({ createStandaloneRuntime });
    const user = scope('user', 'local');
    const workspace = scope('workspace', 'default');
    const session = scope('session', 'owner');
    const currentRun = run('local', 'default', 'owner');
    const userResource = await lifecycle.contribution.openUser?.(context('user', user));
    await lifecycle.contribution.openWorkspace?.(context('workspace', workspace, user));
    await lifecycle.contribution.openSession?.(context('session', session, workspace));
    await lifecycle.contribution.openRun?.(
      context('run', scope('run', 'run'), session, {
        'run.context': { current: () => currentRun },
      }),
    );

    await expect(lifecycle.ensureRuntime(currentRun, {})).rejects.toBe(createFailure);
    await expect(lifecycle.ensureRuntime(currentRun, {})).resolves.toBe(runtime);
    expect(createStandaloneRuntime).toHaveBeenCalledTimes(2);

    await userResource?.close();
    expect(runtime.close).toHaveBeenCalledTimes(1);
  });

  it('runtime ready 与回滚 close 同时失败时保留两个异常与 ready 首因', async () => {
    const readyFailure = new Error('ready failed');
    const closeFailure = new Error('close failed');
    const runtime = {
      ready: Promise.reject(readyFailure),
      close: vi.fn().mockRejectedValue(closeFailure),
    };
    const lifecycle = createExternalPluginLifecycle({
      createStandaloneRuntime: () => runtime as never,
    });
    const user = scope('user', 'local');
    const workspace = scope('workspace', 'default');
    const session = scope('session', 'owner');
    const currentRun = run('local', 'default', 'owner');
    await lifecycle.contribution.openUser?.(context('user', user));
    await lifecycle.contribution.openWorkspace?.(context('workspace', workspace, user));
    await lifecycle.contribution.openSession?.(context('session', session, workspace));
    await lifecycle.contribution.openRun?.(
      context('run', scope('run', 'run'), session, {
        'run.context': { current: () => currentRun },
      }),
    );

    const failure = await lifecycle.ensureRuntime(currentRun, {}).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(AggregateError);
    expect((failure as AggregateError).errors).toEqual([readyFailure, closeFailure]);
    expect((failure as Error & { cause?: unknown }).cause).toBe(readyFailure);
    expect(runtime.close).toHaveBeenCalledTimes(1);
  });

  it('user close 与失败的 opening 交错时不吞掉 ready 与回滚异常', async () => {
    let rejectReady!: (error: unknown) => void;
    const readyFailure = new Error('ready failed');
    const closeFailure = new Error('close failed');
    const ready = new Promise<void>((_resolve, reject) => {
      rejectReady = reject;
    });
    const runtime = { ready, close: vi.fn().mockRejectedValue(closeFailure) };
    const lifecycle = createExternalPluginLifecycle({
      createStandaloneRuntime: () => runtime as never,
    });
    const user = scope('user', 'local');
    const workspace = scope('workspace', 'default');
    const session = scope('session', 'owner');
    const currentRun = run('local', 'default', 'owner');
    const userResource = await lifecycle.contribution.openUser?.(context('user', user));
    await lifecycle.contribution.openWorkspace?.(context('workspace', workspace, user));
    await lifecycle.contribution.openSession?.(context('session', session, workspace));
    await lifecycle.contribution.openRun?.(
      context('run', scope('run', 'run'), session, {
        'run.context': { current: () => currentRun },
      }),
    );

    const opening = lifecycle.ensureRuntime(currentRun, {}).catch((error: unknown) => error);
    const closing = Promise.resolve(userResource?.close()).catch((error: unknown) => error);
    rejectReady(readyFailure);

    const [openingFailure, closingFailure] = await Promise.all([opening, closing]);
    for (const failure of [openingFailure, closingFailure]) {
      expect(failure).toBeInstanceOf(AggregateError);
      expect((failure as AggregateError).errors).toEqual([readyFailure, closeFailure]);
    }
    expect(runtime.close).toHaveBeenCalledTimes(1);
  });
});

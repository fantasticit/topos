import { createAgentHomeLayout, type DocStore, type RunContext } from '@topos/core';
import type {
  PluginDataScopeHandle,
  PluginDataScopeKind,
  PluginProcessRunAttachmentProvider,
  PluginScopeContext,
} from '@topos/plugin-node-api';
import {
  PLUGIN_PROCESS_RUN_ATTACHMENTS_CAPABILITY,
  PLUGIN_USER_RUNTIME_CAPABILITY,
} from '@topos/plugin-node-api';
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

function userRuntime() {
  return {
    runtime: { docs: {}, home: '/home' },
    userId: 'local',
    lifecycleId: 'life',
    pid: 42,
    environment: {},
    openWorkspace: vi.fn(async () => ({})),
    createSession: vi.fn(async () => 'child'),
    audit: vi.fn(async () => undefined),
    launch: vi.fn(async () => ({
      exited: new Promise(() => undefined),
      write: vi.fn(),
      end: vi.fn(),
      stop: vi.fn(),
    })),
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
  it('control 只能用同一 user handle 取回同 generation 的 runtime，关闭后即收回', async () => {
    const runtime = { ready: Promise.resolve(), close: vi.fn() };
    const facade = { listTasks: vi.fn() };
    const lifecycle = createExternalPluginLifecycle({
      createOwnedRuntime: () => runtime as never,
      createHostFacade: () => facade as never,
    });
    const owner = scope('user', 'local');
    const anotherGeneration = scope('user', 'local');
    const resource = await lifecycle.contribution.openUser?.(
      context('user', owner, undefined, {
        [PLUGIN_USER_RUNTIME_CAPABILITY]: { open: userRuntime },
      }),
    );

    expect(lifecycle.controlRuntimeFor(owner)).toBe(facade);
    expect(lifecycle.controlRuntimeFor(anotherGeneration)).toBeUndefined();
    expect(lifecycle.bindPortsFor(owner)?.runtime).toBe(facade);

    await resource?.close();
    expect(lifecycle.controlRuntimeFor(owner)).toBeUndefined();
    expect(lifecycle.bindPortsFor(owner)).toBeUndefined();
    expect(runtime.close).toHaveBeenCalledTimes(1);
  });

  it('打开用户作用域之前，旧分层数据已搬进新落点', async () => {
    const map = new Map<string, string>([
      ['topos.external-agent/users/k-local/tasks/t1.json', '{"id":"t1"}'],
    ]);
    const docs: DocStore = {
      read: async (key) => map.get(key) ?? null,
      write: async (key, text) => void map.set(key, text),
      exists: async (key) => map.has(key),
      delete: async (key) => map.delete(key),
      list: async (prefix = '') => [...map.keys()].filter((key) => key.startsWith(`${prefix}/`)),
    };
    const lifecycle = createExternalPluginLifecycle({
      createOwnedRuntime: () => ({ ready: Promise.resolve(), close: vi.fn() }) as never,
      createHostFacade: () => ({}) as never,
    });
    let seenAtOpen: string | null = 'unset';
    const access = {
      ...userRuntime(),
      runtime: { docs, home: '/home', layout: createAgentHomeLayout('/home') },
    };
    const opened = lifecycle.contribution.openUser?.(
      context('user', scope('user', 'local'), undefined, {
        [PLUGIN_USER_RUNTIME_CAPABILITY]: {
          open: () => {
            seenAtOpen = map.get('users/local/external-agent/tasks/t1.json') ?? null;
            return access;
          },
        },
      }),
    );
    await opened;

    expect(seenAtOpen).toBeNull();
    expect(map.get('users/local/external-agent/tasks/t1.json')).toBe('{"id":"t1"}');
    expect(map.has('topos.external-agent/users/k-local/tasks/t1.json')).toBe(false);
  });

  it('组合根没交用户资源时不起长生命周期运行时（命令行按轮次装配）', async () => {
    const createOwnedRuntime = vi.fn();
    const lifecycle = createExternalPluginLifecycle({
      createOwnedRuntime: createOwnedRuntime as never,
    });
    const owner = scope('user', 'local');
    await lifecycle.contribution.openUser?.(context('user', owner));

    expect(createOwnedRuntime).not.toHaveBeenCalled();
    expect(lifecycle.controlRuntimeFor(owner)).toBeUndefined();
    expect(lifecycle.bindPortsFor(owner)).toBeUndefined();
  });

  it('宿主 I/O 由通用用户资源拼出：审计、工作区与注入的进程启动口都经它', async () => {
    const access = userRuntime();
    const createOwnedRuntime = vi.fn((_options: unknown) => ({
      ready: Promise.resolve(),
      close: vi.fn(),
    }));
    const lifecycle = createExternalPluginLifecycle({
      createOwnedRuntime: createOwnedRuntime as never,
      createHostFacade: () => ({}) as never,
    });
    await lifecycle.contribution.openUser?.(
      context('user', scope('user', 'local'), undefined, {
        [PLUGIN_USER_RUNTIME_CAPABILITY]: { open: () => access },
      }),
    );
    const options = createOwnedRuntime.mock.calls[0]?.[0] as {
      lifecycleId: string;
      pid: number;
      context: unknown;
      audit(task: unknown, action: string, outcome: string): Promise<void>;
      openWorkspace(id: string): Promise<unknown>;
      processes: { access: { launch(options: unknown): Promise<unknown> } };
    };

    expect({
      lifecycleId: options.lifecycleId,
      pid: options.pid,
      context: options.context,
    }).toEqual({
      lifecycleId: 'life',
      pid: 42,
      context: access.runtime,
    });
    await options.openWorkspace('w');
    expect(access.openWorkspace).toHaveBeenCalledWith('w');
    await options.audit(
      {
        ownerSessionId: 'owner',
        workspaceId: 'w',
        directory: { cwd: '/repo' },
        id: 't',
        profile: { name: 'Codex' },
        permission: 'read-only',
      },
      'external.task.started',
      'succeeded',
    );
    expect(access.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        sessionId: 'owner',
        workspaceId: 'w',
        resourceKind: 'external-agent',
      }),
    );
    await options.processes.access.launch({ command: 'x' });
    expect(access.launch).toHaveBeenCalledWith({ command: 'x' });
  });

  it('入库端口由本代的插件间调用端口构造，交给宿主门面', async () => {
    const call = vi.fn(async () => ({ name: 'a.md', content: '' }));
    const createHostFacade = vi.fn((_runtime: unknown, files: unknown) => ({ files }) as never);
    const lifecycle = createExternalPluginLifecycle({
      createOwnedRuntime: () => ({ ready: Promise.resolve(), close: vi.fn() }) as never,
      createHostFacade,
    });
    const owner = scope('user', 'local');
    await lifecycle.contribution.openUser?.({
      ...context('user', owner, undefined, {
        [PLUGIN_USER_RUNTIME_CAPABILITY]: { open: userRuntime },
      }),
      peers: { call } as never,
    });

    const files = createHostFacade.mock.calls[0]?.[1] as {
      fetchReference(input: Record<string, unknown>): Promise<unknown>;
    };
    await files.fetchReference({ workspaceId: 'w', id: 'a', maxBytes: 1 });
    expect(call).toHaveBeenCalledWith('@topos/plugin-artifact', 'library.fetch-reference', {
      workspaceId: 'w',
      id: 'a',
      maxBytes: 1,
    });
  });

  it('委派会话工厂把绑定交给宿主在进列表前做，绑定失败整条撤回并原样报错', async () => {
    const access = userRuntime();
    const prepared: string[] = [];
    access.createSession = vi.fn(
      async (_workspaceId: string, options?: { prepare?: (id: string) => Promise<void> }) => {
        prepared.push('child');
        await options?.prepare?.('child');
        return 'child';
      },
    );
    const lifecycle = createExternalPluginLifecycle({
      createOwnedRuntime: () => ({ ready: Promise.resolve(), close: vi.fn() }) as never,
      createHostFacade: () => ({ openSession: vi.fn() }) as never,
    });
    const user = scope('user', 'local');
    const workspace = scope('workspace', 'default');
    const session = scope('session', 'owner');
    const currentRun = run('local', 'default', 'owner');
    await lifecycle.contribution.openUser?.(
      context('user', user, undefined, {
        [PLUGIN_USER_RUNTIME_CAPABILITY]: { open: () => access },
      }),
    );
    await lifecycle.contribution.openWorkspace?.(context('workspace', workspace, user));
    await lifecycle.contribution.openSession?.(context('session', session, workspace));
    await lifecycle.contribution.openRun?.(
      context('run', scope('run', 'run'), session, {
        'run.context': { current: () => currentRun },
      }),
    );

    const factory = lifecycle.sessionFactoryFor(currentRun);
    await expect(factory?.('default', { agent: 'missing', project: '/nowhere' })).rejects.toThrow();
    expect(access.createSession).toHaveBeenCalledWith('default', {
      prepare: expect.any(Function),
    });
    expect(prepared).toEqual(['child']);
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

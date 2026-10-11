import { describe, expect, it, vi } from 'vitest';

import type { PluginControlContext, PluginDataScopeHandle } from '@topos/plugin-node-api';

import { createExternalTaskControl } from '@/task-control.js';

function userScope(
  assertActive: PluginDataScopeHandle['assertActive'] = () => ({
    plugin: { id: '@topos/plugin-external-agent', version: '0.0.1', generation: 1 },
    kind: 'user',
    id: 'local',
    epoch: 1,
  }),
): PluginDataScopeHandle {
  return {
    assertActive,
    onInvalidate: () => () => undefined,
  };
}

function context(scope?: PluginDataScopeHandle): PluginControlContext {
  return {
    home: '/tmp/topos-external-agent-task-control',
    userId: 'local',
    workspaceId: 'selected',
    ...(scope === undefined ? {} : { userScope: scope }),
  };
}

function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

describe('外部 Agent 任务控制面', () => {
  it('检查任务时先按会话与工作区校验所有权', async () => {
    const scope = userScope();
    const task = { id: 'task-a', ownerSessionId: 'owner', workspaceId: 'workspace-a' };
    const getTask = vi.fn().mockResolvedValue(task);
    const runtime = { ready: Promise.resolve(), getTask };
    const control = createExternalTaskControl(() => runtime as never);

    await expect(
      control.handle(context(scope), 'external-agent.inspect', {
        sessionId: 'owner',
        workspaceId: 'workspace-a',
        taskId: 'task-a',
      }),
    ).resolves.toBe(task);
    expect(getTask).toHaveBeenCalledWith('task-a', 'owner', 'workspace-a');
  });

  it('读取日志前先取得有权任务，非数字游标按从头读取处理', async () => {
    const scope = userScope();
    const task = { id: 'task-a', ownerSessionId: 'owner', workspaceId: 'workspace-a' };
    const getTask = vi.fn().mockResolvedValue(task);
    const readTaskLog = vi.fn().mockResolvedValue([{ seq: 1 }]);
    const runtime = { ready: Promise.resolve(), getTask, readTaskLog };
    const control = createExternalTaskControl(() => runtime as never);

    await expect(
      control.handle(context(scope), 'external-agent.logs', {
        sessionId: 'owner',
        workspaceId: 'workspace-a',
        taskId: 'task-a',
        after: '1',
      }),
    ).resolves.toEqual([{ seq: 1 }]);
    expect(getTask).toHaveBeenCalledWith('task-a', 'owner', 'workspace-a');
    expect(readTaskLog).toHaveBeenCalledWith(task, 0);
    expect(getTask.mock.invocationCallOrder[0]).toBeLessThan(
      readTaskLog.mock.invocationCallOrder[0]!,
    );
  });

  it('只读取当前任务已记录轮次的交付内容', async () => {
    const scope = userScope();
    const task = {
      id: 'task-a',
      ownerSessionId: 'owner',
      workspaceId: 'workspace-a',
      turns: [{ id: 'instruction-a', input: { locator: 'input-a' } }],
    };
    const getTask = vi.fn().mockResolvedValue(task);
    const readTaskInput = vi.fn().mockResolvedValue('交付内容');
    const runtime = { ready: Promise.resolve(), getTask, readTaskInput };
    const control = createExternalTaskControl(() => runtime as never);

    await expect(
      control.handle(context(scope), 'external-agent.input', {
        sessionId: 'owner',
        workspaceId: 'workspace-a',
        taskId: 'task-a',
        instructionId: 'instruction-a',
      }),
    ).resolves.toBe('交付内容');
    expect(getTask).toHaveBeenCalledWith('task-a', 'owner', 'workspace-a');
    expect(readTaskInput).toHaveBeenCalledWith(task.turns[0]!.input);
  });

  it('指令不属于该任务时不读取任何输入', async () => {
    const scope = userScope();
    const task = { id: 'task-a', turns: [{ id: 'instruction-a', input: 'input-a' }] };
    const readTaskInput = vi.fn();
    const runtime = {
      ready: Promise.resolve(),
      getTask: vi.fn().mockResolvedValue(task),
      readTaskInput,
    };
    const control = createExternalTaskControl(() => runtime as never);

    await expect(
      control.handle(context(scope), 'external-agent.input', {
        sessionId: 'owner',
        workspaceId: 'workspace-a',
        taskId: 'task-a',
        instructionId: 'instruction-other',
      }),
    ).rejects.toThrow();
    expect(readTaskInput).not.toHaveBeenCalled();
  });
});

describe('External Agent 任务控制生命周期', () => {
  it('恢复尚未就绪时不读取任务，就绪后从同一 facade 读取', async () => {
    const scope = userScope();
    const recovery = deferred();
    const listTasks = vi.fn().mockResolvedValue([{ id: 'recovered' }]);
    const runtime = { ready: recovery.promise, listTasks };
    const runtimeForScope = vi.fn(() => runtime as never);
    const control = createExternalTaskControl(runtimeForScope);

    const listed = control.handle(context(scope), 'external-agent.tasks', {
      sessionId: 'owner',
      workspaceId: 'workspace-a',
    });
    await Promise.resolve();

    expect(runtimeForScope).toHaveBeenCalledTimes(1);
    expect(listTasks).not.toHaveBeenCalled();
    recovery.resolve();
    await expect(listed).resolves.toEqual([{ id: 'recovered' }]);
    expect(listTasks).toHaveBeenCalledWith('owner', 'workspace-a');
  });

  it('恢复失败时传播原异常且不读取任务', async () => {
    const scope = userScope();
    const recovery = deferred();
    const failure = new Error('recovery failed');
    const listTasks = vi.fn();
    const control = createExternalTaskControl(
      () => ({ ready: recovery.promise, listTasks }) as never,
    );

    const listed = control.handle(context(scope), 'external-agent.tasks', {
      sessionId: 'owner',
      workspaceId: 'workspace-a',
    });
    recovery.reject(failure);

    await expect(listed).rejects.toBe(failure);
    expect(listTasks).not.toHaveBeenCalled();
  });

  it('等待恢复期间 user scope 关闭时不使用旧 facade 读取', async () => {
    let active = true;
    const scope = userScope(() => {
      if (!active) {
        throw new Error('scope closed');
      }
      return {
        plugin: { id: '@topos/plugin-external-agent', version: '0.0.1', generation: 1 },
        kind: 'user',
        id: 'local',
        epoch: 1,
      };
    });
    const recovery = deferred();
    const listTasks = vi.fn();
    const runtime = { ready: recovery.promise, listTasks };
    const control = createExternalTaskControl(() => runtime as never);

    const listed = control.handle(context(scope), 'external-agent.tasks', {
      sessionId: 'owner',
      workspaceId: 'workspace-a',
    });
    active = false;
    recovery.resolve();

    await expect(listed).rejects.toThrow('scope closed');
    expect(listTasks).not.toHaveBeenCalled();
  });

  it('等待恢复期间 runtime 换代时不使用旧 facade 读取', async () => {
    const scope = userScope();
    const recovery = deferred();
    const oldGetTask = vi.fn();
    const oldRuntime = { ready: recovery.promise, getTask: oldGetTask };
    const nextRuntime = { ready: Promise.resolve(), getTask: vi.fn() };
    let current = oldRuntime;
    const control = createExternalTaskControl(() => current as never);

    const inspected = control.handle(context(scope), 'external-agent.inspect', {
      sessionId: 'owner',
      workspaceId: 'workspace-a',
      taskId: 'task-a',
    });
    current = nextRuntime;
    recovery.resolve();

    await expect(inspected).rejects.toThrow();
    expect(oldGetTask).not.toHaveBeenCalled();
    expect(nextRuntime.getTask).not.toHaveBeenCalled();
  });

  it('getTask 在途时 scope 关闭则丢弃旧任务且不继续读日志', async () => {
    let active = true;
    const scope = userScope(() => {
      if (!active) {
        throw new Error('scope closed');
      }
      return {
        plugin: { id: '@topos/plugin-external-agent', version: '0.0.1', generation: 1 },
        kind: 'user',
        id: 'local',
        epoch: 1,
      };
    });
    const readingTask = deferred<{ readonly id: string }>();
    const readTaskLog = vi.fn();
    const runtime = {
      ready: Promise.resolve(),
      getTask: vi.fn(() => readingTask.promise),
      readTaskLog,
    };
    const control = createExternalTaskControl(() => runtime as never);

    const logs = control.handle(context(scope), 'external-agent.logs', {
      sessionId: 'owner',
      workspaceId: 'workspace-a',
      taskId: 'task-a',
    });
    await Promise.resolve();
    active = false;
    readingTask.resolve({ id: 'task-a' });

    await expect(logs).rejects.toThrow('scope closed');
    expect(readTaskLog).not.toHaveBeenCalled();
  });

  it('日志读取在途时 facade 换代则不返回旧结果', async () => {
    const scope = userScope();
    const readingLog = deferred<readonly { readonly seq: number }[]>();
    const oldRuntime = {
      ready: Promise.resolve(),
      getTask: vi.fn().mockResolvedValue({ id: 'task-a' }),
      readTaskLog: vi.fn(() => readingLog.promise),
    };
    const nextRuntime = { ...oldRuntime, readTaskLog: vi.fn() };
    let current = oldRuntime;
    const control = createExternalTaskControl(() => current as never);

    const logs = control.handle(context(scope), 'external-agent.logs', {
      sessionId: 'owner',
      workspaceId: 'workspace-a',
      taskId: 'task-a',
    });
    await vi.waitFor(() => expect(oldRuntime.readTaskLog).toHaveBeenCalledOnce());
    current = nextRuntime;
    readingLog.resolve([{ seq: 1 }]);

    await expect(logs).rejects.toThrow();
  });

  it('显式工作区中的会话只读取 owner user runtime 内对应任务', async () => {
    const scope = userScope();
    const tasks = [{ id: 'task-a', status: 'running' }];
    const listTasks = vi.fn().mockResolvedValue(tasks);
    const runtime = { ready: Promise.resolve(), listTasks };
    const control = createExternalTaskControl((candidate) =>
      candidate === scope ? (runtime as never) : undefined,
    );

    await expect(
      control.handle(context(scope), 'external-agent.tasks', {
        sessionId: 'owner',
        workspaceId: 'workspace-a',
      }),
    ).resolves.toBe(tasks);
    expect(listTasks).toHaveBeenCalledWith('owner', 'workspace-a');
    expect(control.dataScope).toBe('user');
  });

  it('未显式传工作区时优先使用会话所属工作区，不误用当前选中项', async () => {
    const scope = userScope();
    const listTasks = vi.fn().mockResolvedValue([]);
    const runtime = { ready: Promise.resolve(), listTasks };
    const control = createExternalTaskControl(() => runtime as never);
    const ownerContext: PluginControlContext = {
      ...context(scope),
      agent: {
        session: () => ({ workspaceId: 'session-workspace', phase: 'idle' }),
      } as never,
    };

    await control.handle(ownerContext, 'external-agent.tasks', { sessionId: 'owner' });

    expect(listTasks).toHaveBeenCalledWith('owner', 'session-workspace');
  });

  it('缺少 user handle 或 handle 不属于当前 generation 时 fail-closed', async () => {
    const scope = userScope();
    const control = createExternalTaskControl(() => undefined);

    await expect(
      control.handle(context(), 'external-agent.tasks', {
        sessionId: 'owner',
        workspaceId: 'workspace-a',
      }),
    ).rejects.toThrow();
    await expect(
      control.handle(context(scope), 'external-agent.tasks', {
        sessionId: 'owner',
        workspaceId: 'workspace-a',
      }),
    ).rejects.toThrow();
  });

  it('会话与当前选中项都无法给出工作区时在读取 runtime 前拒绝', async () => {
    const scope = userScope();
    const runtimeForScope = vi.fn(
      () => ({ ready: Promise.resolve(), listTasks: vi.fn() }) as never,
    );
    const control = createExternalTaskControl(runtimeForScope);

    await expect(
      control.handle(
        { home: '/tmp/topos-external-agent-task-control', userScope: scope },
        'external-agent.tasks',
        { sessionId: 'owner' },
      ),
    ).rejects.toThrow();
    expect(runtimeForScope).not.toHaveBeenCalled();
  });
});

describe('External Agent 任务变更控制', () => {
  it('取消先按会话与工作区取得任务，再经 facade 取消并复验 identity', async () => {
    const scope = userScope();
    const task = { id: 'task-a', status: 'queued' };
    const getTask = vi.fn().mockResolvedValue(task);
    const cancelTask = vi.fn().mockResolvedValue({ ...task, status: 'cancelled' });
    const runtime = { ready: Promise.resolve(), getTask, cancelTask };
    const control = createExternalTaskControl(() => runtime as never);

    await expect(
      control.handle(context(scope), 'external-agent.cancel', {
        sessionId: 'owner',
        workspaceId: 'workspace-a',
        taskId: 'task-a',
      }),
    ).resolves.toMatchObject({ status: 'cancelled' });
    expect(getTask).toHaveBeenCalledWith('task-a', 'owner', 'workspace-a');
    expect(cancelTask).toHaveBeenCalledWith('task-a', 'owner', 'workspace-a');
    expect(getTask.mock.invocationCallOrder[0]).toBeLessThan(
      cancelTask.mock.invocationCallOrder[0]!,
    );
  });

  it.each(['running', 'queued'] as const)(
    '%s 任务审阅与合入在解析专属参数前拒绝',
    async (status) => {
      const scope = userScope();
      const diffTask = vi.fn();
      const mergeTask = vi.fn();
      const runtime = {
        ready: Promise.resolve(),
        getTask: vi.fn().mockResolvedValue({ id: 'task-a', status }),
        diffTask,
        mergeTask,
      };
      const control = createExternalTaskControl(() => runtime as never);
      const base = { sessionId: 'owner', workspaceId: 'workspace-a', taskId: 'task-a' };

      const failures = await Promise.all(
        [
          control.handle(context(scope), 'external-agent.merge', base),
          control.handle(context(scope), 'external-agent.diff', { ...base, targetBranch: 1 }),
        ].map((pending) =>
          pending.then(
            () => undefined,
            (error: unknown) => error,
          ),
        ),
      );
      for (const failure of failures) {
        expect(failure).toBeInstanceOf(Error);
        expect('code' in (failure as object)).toBe(false);
      }
      expect(diffTask).not.toHaveBeenCalled();
      expect(mergeTask).not.toHaveBeenCalled();
    },
  );

  it('落定任务按旧顺序解析参数并调用 facade，并把调用方中止信号交给收尾等待', async () => {
    const scope = userScope();
    const task = { id: 'task-a', status: 'completed' };
    const diffTask = vi.fn().mockResolvedValue({ fingerprint: 'review' });
    const mergeTask = vi.fn().mockResolvedValue({ conflict: false });
    const runtime = {
      ready: Promise.resolve(),
      getTask: vi.fn().mockResolvedValue(task),
      diffTask,
      mergeTask,
    };
    const control = createExternalTaskControl(() => runtime as never);
    const base = { sessionId: 'owner', workspaceId: 'workspace-a', taskId: 'task-a' };

    const { signal } = new AbortController();
    const caller = { ...context(scope), signal };

    await control.handle(caller, 'external-agent.diff', { ...base, targetBranch: 'main' });
    await control.handle(caller, 'external-agent.merge', {
      ...base,
      fingerprint: 'review',
      targetBranch: 'main',
    });

    expect(diffTask).toHaveBeenCalledWith('task-a', 'owner', 'main', 'workspace-a', signal);
    expect(mergeTask).toHaveBeenCalledWith(
      'task-a',
      'owner',
      'review',
      'main',
      'workspace-a',
      signal,
    );
  });

  it('变更操作在途时 scope 或 facade 换代均不返回旧结果', async () => {
    let active = true;
    const scope = userScope(() => {
      if (!active) {
        throw new Error('scope closed');
      }
      return {
        plugin: { id: '@topos/plugin-external-agent', version: '0.0.1', generation: 1 },
        kind: 'user',
        id: 'local',
        epoch: 1,
      };
    });
    const cancelling = deferred<{ readonly status: string }>();
    const merging = deferred<{ readonly conflict: boolean }>();
    const oldRuntime = {
      ready: Promise.resolve(),
      getTask: vi.fn().mockResolvedValue({ id: 'task-a', status: 'completed' }),
      cancelTask: vi.fn(() => cancelling.promise),
      mergeTask: vi.fn(() => merging.promise),
    };
    let current = oldRuntime;
    const control = createExternalTaskControl(() => current as never);
    const base = { sessionId: 'owner', workspaceId: 'workspace-a', taskId: 'task-a' };

    const cancel = control.handle(context(scope), 'external-agent.cancel', base);
    await vi.waitFor(() => expect(oldRuntime.cancelTask).toHaveBeenCalledOnce());
    active = false;
    cancelling.resolve({ status: 'cancelled' });
    await expect(cancel).rejects.toThrow('scope closed');

    active = true;
    const merge = control.handle(context(scope), 'external-agent.merge', {
      ...base,
      fingerprint: 'review',
    });
    await vi.waitFor(() => expect(oldRuntime.mergeTask).toHaveBeenCalledOnce());
    current = { ...oldRuntime, mergeTask: vi.fn() };
    merging.resolve({ conflict: false });
    await expect(merge).rejects.toThrow();
  });
});

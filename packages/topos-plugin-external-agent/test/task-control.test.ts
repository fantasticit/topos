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

function deferred() {
  let resolve!: () => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<void>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

describe('外部 Agent 任务控制面', () => {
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
    const control = createExternalTaskControl(() => ({ ready: recovery.promise, listTasks }));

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
    const oldListTasks = vi.fn();
    const oldRuntime = { ready: recovery.promise, listTasks: oldListTasks };
    const nextRuntime = { ready: Promise.resolve(), listTasks: vi.fn() };
    let current = oldRuntime;
    const control = createExternalTaskControl(() => current as never);

    const listed = control.handle(context(scope), 'external-agent.tasks', {
      sessionId: 'owner',
      workspaceId: 'workspace-a',
    });
    current = nextRuntime;
    recovery.resolve();

    await expect(listed).rejects.toThrow();
    expect(oldListTasks).not.toHaveBeenCalled();
    expect(nextRuntime.listTasks).not.toHaveBeenCalled();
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

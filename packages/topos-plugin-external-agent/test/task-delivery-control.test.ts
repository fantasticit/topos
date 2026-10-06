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
  return { assertActive, onInvalidate: () => () => undefined };
}

function context(scope: PluginDataScopeHandle): PluginControlContext {
  return {
    home: '/tmp/topos-external-agent-delivery-control',
    userId: 'local',
    workspaceId: 'selected',
    userScope: scope,
  };
}

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const IDENTITY = {
  sessionId: 'owner',
  workspaceId: 'workspace',
  taskId: 'task-a',
} as const;

describe('External Agent 任务交付控制面', () => {
  it('读取对话时先校验任务归属，并兼容旧 RPC 的可选读取参数', async () => {
    const task = { id: IDENTITY.taskId };
    const getTask = vi.fn().mockResolvedValue(task);
    const readConversation = vi.fn().mockResolvedValue({ messages: [] });
    const runtime = { ready: Promise.resolve(), getTask, readConversation };
    const control = createExternalTaskControl(() => runtime as never);

    await expect(
      control.handle(context(userScope()), 'external-agent.read-conversation', {
        ...IDENTITY,
        messageId: 'message-a',
        afterSeq: 2,
        afterId: 'message-before',
        offset: 4,
        ignored: true,
      }),
    ).resolves.toEqual({ messages: [] });
    expect(getTask).toHaveBeenCalledWith('task-a', 'owner', 'workspace');
    expect(readConversation).toHaveBeenCalledWith('task-a', 'owner', 'workspace', {
      id: 'message-a',
      afterSeq: 2,
      afterId: 'message-before',
      offset: 4,
    });
    expect(getTask.mock.invocationCallOrder[0]).toBeLessThan(
      readConversation.mock.invocationCallOrder[0]!,
    );
  });

  it('恢复待执行指令时保持先查任务、再确认、再解析指令的错误优先级', async () => {
    const getTask = vi.fn().mockResolvedValue({ id: IDENTITY.taskId });
    const resumePending = vi.fn();
    const runtime = { ready: Promise.resolve(), getTask, resumePending };
    const control = createExternalTaskControl(() => runtime as never);

    await expect(
      control.handle(context(userScope()), 'external-agent.resume-pending', IDENTITY),
    ).rejects.toThrow('请先核对执行结果');
    expect(getTask).toHaveBeenCalledOnce();
    expect(resumePending).not.toHaveBeenCalled();

    await expect(
      control.handle(context(userScope()), 'external-agent.resume-pending', {
        ...IDENTITY,
        confirmed: true,
        instructionId: 'instruction-a',
      }),
    ).resolves.toEqual(undefined);
    expect(resumePending).toHaveBeenCalledWith('task-a', 'owner', 'workspace', 'instruction-a');
  });

  it.each([
    ['external-agent.handoffs-pause', 'setHandoffsPaused'],
    ['external-agent.continuation-pause', 'setContinuationPaused'],
  ] as const)('%s 只接受布尔状态并把完整作用域交给 facade', async (method, operation) => {
    const getTask = vi.fn().mockResolvedValue({ id: IDENTITY.taskId });
    const change = vi.fn().mockResolvedValue({ id: IDENTITY.taskId });
    const runtime = { ready: Promise.resolve(), getTask, [operation]: change };
    const control = createExternalTaskControl(() => runtime as never);

    await expect(
      control.handle(context(userScope()), method, { ...IDENTITY, paused: 'true' }),
    ).rejects.toThrow('请指定是否暂停');
    expect(change).not.toHaveBeenCalled();
    await control.handle(context(userScope()), method, { ...IDENTITY, paused: true });
    expect(change).toHaveBeenCalledWith('task-a', 'owner', 'workspace', true);
  });
});

describe('External Agent 任务交付控制生命周期', () => {
  it.each([
    ['external-agent.read-conversation', 'readConversation', {}],
    [
      'external-agent.resume-pending',
      'resumePending',
      { confirmed: true, instructionId: 'instruction-a' },
    ],
    ['external-agent.handoffs-pause', 'setHandoffsPaused', { paused: true }],
    ['external-agent.continuation-pause', 'setContinuationPaused', { paused: true }],
  ] as const)('%s 在 facade 换代后丢弃在途结果', async (method, operation, params) => {
    const pending = deferred<unknown>();
    const oldRuntime = {
      ready: Promise.resolve(),
      getTask: vi.fn().mockResolvedValue({ id: IDENTITY.taskId }),
      [operation]: vi.fn(() => pending.promise),
    };
    const nextRuntime = { ready: Promise.resolve(), getTask: vi.fn() };
    let current = oldRuntime;
    const control = createExternalTaskControl(() => current as never);

    const result = control.handle(context(userScope()), method, { ...IDENTITY, ...params });
    await vi.waitFor(() => expect(oldRuntime[operation]).toHaveBeenCalledOnce());
    current = nextRuntime;
    pending.resolve({ stale: true });

    await expect(result).rejects.toThrow('已换代');
  });
});

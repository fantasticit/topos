import { requiredString } from '@topos/core/plugin-control';
import {
  controlContribution,
  type PluginControlContext,
  type PluginDataScopeHandle,
} from '@topos/plugin-node-api';

import type { ExternalHostFacade } from './plugin-lifecycle.js';

export const EXTERNAL_AGENT_TASK_CONTROL_METHODS = [
  'external-agent.tasks',
  'external-agent.inspect',
  'external-agent.logs',
  'external-agent.input',
  'external-agent.cancel',
  'external-agent.diff',
  'external-agent.merge',
  'external-agent.read-conversation',
  'external-agent.resume-pending',
  'external-agent.handoffs-pause',
  'external-agent.continuation-pause',
] as const;

type ExternalTaskControlRuntime = Pick<
  ExternalHostFacade,
  | 'ready'
  | 'listTasks'
  | 'getTask'
  | 'readTaskLog'
  | 'readTaskInput'
  | 'cancelTask'
  | 'diffTask'
  | 'mergeTask'
  | 'readConversation'
  | 'resumePending'
  | 'setHandoffsPaused'
  | 'setContinuationPaused'
>;
type RuntimeForScope = (scope: PluginDataScopeHandle) => ExternalTaskControlRuntime | undefined;

function workspaceIdOf(
  context: PluginControlContext,
  params: Record<string, unknown>,
  sessionId: string,
) {
  if (params.workspaceId !== undefined) {
    return requiredString(params, 'workspaceId');
  }
  return context.agent?.session(sessionId)?.workspaceId ?? context.workspaceId;
}

function runtimeOf(
  scope: PluginDataScopeHandle | undefined,
  runtimeForScope: RuntimeForScope,
): readonly [PluginDataScopeHandle, ExternalTaskControlRuntime] {
  if (scope === undefined) {
    throw new Error('外部 Agent 任务控制面缺少用户作用域。');
  }
  const runtime = runtimeForScope(scope);
  if (runtime === undefined) {
    throw new Error('外部 Agent 任务运行时当前不可用。');
  }
  return [scope, runtime];
}

function assertRuntimeCurrent(
  scope: PluginDataScopeHandle,
  runtime: ExternalTaskControlRuntime,
  runtimeForScope: RuntimeForScope,
): void {
  scope.assertActive();
  if (runtimeForScope(scope) !== runtime) {
    throw new Error('外部 Agent 任务运行时已换代。');
  }
}

function optionalString(params: Record<string, unknown>, field: string): string | undefined {
  return params[field] === undefined ? undefined : requiredString(params, field);
}

interface TaskChangeIdentity {
  readonly taskId: string;
  readonly sessionId: string;
  readonly workspaceId: string;
  /** 调用方（如界面请求）的中止信号：断开后审阅入口不再空等执行体收尾。 */
  readonly signal: AbortSignal | undefined;
}

async function handleTaskChange(
  method: string,
  params: Record<string, unknown>,
  identity: TaskChangeIdentity,
  status: unknown,
  scope: PluginDataScopeHandle,
  runtime: ExternalTaskControlRuntime,
  runtimeForScope: RuntimeForScope,
): Promise<unknown> {
  const { taskId, sessionId, workspaceId, signal } = identity;
  if (method === 'external-agent.cancel') {
    const cancelled = await runtime.cancelTask(taskId, sessionId, workspaceId);
    assertRuntimeCurrent(scope, runtime, runtimeForScope);
    return cancelled;
  }
  if (status === 'running' || status === 'queued') {
    throw new Error('请先停止执行或等待任务完成，再审阅差异。');
  }
  if (method === 'external-agent.diff') {
    const diff = await runtime.diffTask(
      taskId,
      sessionId,
      optionalString(params, 'targetBranch'),
      workspaceId,
      signal,
    );
    assertRuntimeCurrent(scope, runtime, runtimeForScope);
    return diff;
  }
  const fingerprint = requiredString(params, 'fingerprint');
  const merged = await runtime.mergeTask(
    taskId,
    sessionId,
    fingerprint,
    optionalString(params, 'targetBranch'),
    workspaceId,
    signal,
  );
  assertRuntimeCurrent(scope, runtime, runtimeForScope);
  return merged;
}

function conversationRequest(params: Record<string, unknown>) {
  return {
    ...(typeof params.messageId === 'string' ? { id: params.messageId } : {}),
    ...(typeof params.afterSeq === 'number' ? { afterSeq: params.afterSeq } : {}),
    ...(typeof params.afterId === 'string' ? { afterId: params.afterId } : {}),
    ...(typeof params.offset === 'number' ? { offset: params.offset } : {}),
  };
}

async function handleTaskDelivery(
  method: string,
  params: Record<string, unknown>,
  identity: { readonly taskId: string; readonly sessionId: string; readonly workspaceId: string },
  scope: PluginDataScopeHandle,
  runtime: ExternalTaskControlRuntime,
  runtimeForScope: RuntimeForScope,
): Promise<unknown> {
  const { taskId, sessionId, workspaceId } = identity;
  let result: unknown;
  if (method === 'external-agent.read-conversation') {
    result = await runtime.readConversation(
      taskId,
      sessionId,
      workspaceId,
      conversationRequest(params),
    );
  } else if (method === 'external-agent.resume-pending') {
    if (params.confirmed !== true) {
      throw new Error('请先核对执行结果，再确认继续尚未执行的指令。');
    }
    result = await runtime.resumePending(
      taskId,
      sessionId,
      workspaceId,
      requiredString(params, 'instructionId'),
    );
  } else {
    if (typeof params.paused !== 'boolean') {
      throw new Error(
        method === 'external-agent.handoffs-pause'
          ? '请指定是否暂停自动交接。'
          : '请指定是否暂停自动续接。',
      );
    }
    const change =
      method === 'external-agent.handoffs-pause'
        ? runtime.setHandoffsPaused
        : runtime.setContinuationPaused;
    result = await change(taskId, sessionId, workspaceId, params.paused);
  }
  assertRuntimeCurrent(scope, runtime, runtimeForScope);
  return result;
}

export function createExternalTaskControl(runtimeForScope: RuntimeForScope) {
  return controlContribution(
    EXTERNAL_AGENT_TASK_CONTROL_METHODS,
    async (context, method, params) => {
      if (!EXTERNAL_AGENT_TASK_CONTROL_METHODS.includes(method as never)) {
        throw new Error('不支持的外部 Agent 任务操作。');
      }
      const sessionId = requiredString(params, 'sessionId');
      const workspaceId = workspaceIdOf(context, params, sessionId);
      if (workspaceId === undefined) {
        throw new Error('请先选择工作区。');
      }
      const [scope, runtime] = runtimeOf(context.userScope, runtimeForScope);
      await runtime.ready;
      assertRuntimeCurrent(scope, runtime, runtimeForScope);
      if (method !== 'external-agent.tasks') {
        const taskId = requiredString(params, 'taskId');
        const task = await runtime.getTask(taskId, sessionId, workspaceId);
        assertRuntimeCurrent(scope, runtime, runtimeForScope);
        if (method === 'external-agent.inspect') {
          return task;
        }
        if (method === 'external-agent.logs') {
          const logs = await runtime.readTaskLog(
            task,
            typeof params.after === 'number' ? params.after : 0,
          );
          assertRuntimeCurrent(scope, runtime, runtimeForScope);
          return logs;
        }
        if (
          method === 'external-agent.cancel' ||
          method === 'external-agent.diff' ||
          method === 'external-agent.merge'
        ) {
          return handleTaskChange(
            method,
            params,
            { taskId, sessionId, workspaceId, signal: context.signal },
            task.status,
            scope,
            runtime,
            runtimeForScope,
          );
        }
        if (
          method === 'external-agent.read-conversation' ||
          method === 'external-agent.resume-pending' ||
          method === 'external-agent.handoffs-pause' ||
          method === 'external-agent.continuation-pause'
        ) {
          return handleTaskDelivery(
            method,
            params,
            { taskId, sessionId, workspaceId },
            scope,
            runtime,
            runtimeForScope,
          );
        }
        const instructionId = requiredString(params, 'instructionId');
        const turn = task.turns?.find((item) => item.id === instructionId);
        if (turn === undefined) {
          throw new Error('该轮次尚未记录交付内容。');
        }
        const input = await runtime.readTaskInput(turn.input);
        assertRuntimeCurrent(scope, runtime, runtimeForScope);
        return input;
      }
      const tasks = await runtime.listTasks(sessionId, workspaceId);
      assertRuntimeCurrent(scope, runtime, runtimeForScope);
      return tasks;
    },
    { dataScope: 'user' },
  );
}

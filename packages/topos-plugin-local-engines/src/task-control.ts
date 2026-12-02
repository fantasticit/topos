/**
 * 本插件界面读引擎任务、停止执行用的 control（轮次脚注卡、详情面板）。挂在用户作用域，经运行时门面读；
 * 只认本插件自己的任务。
 */
import { requiredString } from '@topos/core/plugin-control';
import {
  controlContribution,
  type PluginControlContext,
  type PluginDataScopeHandle,
} from '@topos/plugin-node-api';

import type { ExternalHostFacade } from './plugin-lifecycle.js';

export const EXTERNAL_AGENT_TASK_CONTROL_METHODS = [
  'local-engines.tasks',
  'local-engines.inspect',
  'local-engines.logs',
  'local-engines.input',
  'local-engines.cancel',
] as const;

type ExternalTaskControlRuntime = Pick<
  ExternalHostFacade,
  'ready' | 'listTasks' | 'getTask' | 'readTaskLog' | 'readTaskInput' | 'cancelTask'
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

async function handleTask(
  method: string,
  params: Record<string, unknown>,
  identity: { readonly sessionId: string; readonly workspaceId: string },
  runtime: ExternalTaskControlRuntime,
  current: () => void,
): Promise<unknown> {
  const { sessionId, workspaceId } = identity;
  const taskId = requiredString(params, 'taskId');
  const task = await runtime.getTask(taskId, sessionId, workspaceId);
  current();
  if (method === 'local-engines.inspect') {
    return task;
  }
  if (method === 'local-engines.logs') {
    const logs = await runtime.readTaskLog(
      task,
      typeof params.after === 'number' ? params.after : 0,
    );
    current();
    return logs;
  }
  if (method === 'local-engines.cancel') {
    const cancelled = await runtime.cancelTask(taskId, sessionId, workspaceId);
    current();
    return cancelled;
  }
  const instructionId = requiredString(params, 'instructionId');
  const turn = task.turns?.find((item) => item.id === instructionId);
  if (turn === undefined) {
    throw new Error('该轮次尚未记录交付内容。');
  }
  const input = await runtime.readTaskInput(turn.input);
  current();
  return input;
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
      const current = () => assertRuntimeCurrent(scope, runtime, runtimeForScope);
      await runtime.ready;
      current();
      if (method !== 'local-engines.tasks') {
        return handleTask(method, params, { sessionId, workspaceId }, runtime, current);
      }
      const tasks = await runtime.listTasks(sessionId, workspaceId);
      current();
      return tasks;
    },
    { dataScope: 'user' },
  );
}

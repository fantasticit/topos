import { requiredString } from '@topos/core/plugin-control';
import {
  controlContribution,
  type PluginControlContext,
  type PluginDataScopeHandle,
} from '@topos/plugin-node-api';

import type { ExternalHostFacade } from './plugin-lifecycle.js';

export const EXTERNAL_AGENT_TASK_CONTROL_METHODS = ['external-agent.tasks'] as const;

type ExternalTaskControlRuntime = Pick<ExternalHostFacade, 'ready' | 'listTasks'>;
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

export function createExternalTaskControl(runtimeForScope: RuntimeForScope) {
  return controlContribution(
    EXTERNAL_AGENT_TASK_CONTROL_METHODS,
    async (context, method, params) => {
      if (method !== 'external-agent.tasks') {
        throw new Error('不支持的外部 Agent 任务操作。');
      }
      const sessionId = requiredString(params, 'sessionId');
      const workspaceId = workspaceIdOf(context, params, sessionId);
      if (workspaceId === undefined) {
        throw new Error('请先选择工作区。');
      }
      const [scope, runtime] = runtimeOf(context.userScope, runtimeForScope);
      await runtime.ready;
      scope.assertActive();
      if (runtimeForScope(scope) !== runtime) {
        throw new Error('外部 Agent 任务运行时已换代。');
      }
      return runtime.listTasks(sessionId, workspaceId);
    },
    { dataScope: 'user' },
  );
}

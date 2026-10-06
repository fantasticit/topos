import { requiredString } from '@topos/core/plugin-control';
import { controlContribution, type PluginDataScopeHandle } from '@topos/plugin-node-api';

import type { MonitorQuery, MonitorSnapshot } from './monitor.js';

export const EXTERNAL_MONITOR_METHOD = 'external-agent.monitor';

interface MonitorControlRuntime {
  readonly ready: Promise<void>;
  readMonitor(workspaceId: string, query: MonitorQuery): Promise<MonitorSnapshot>;
}

type RuntimeForScope = (scope: PluginDataScopeHandle) => MonitorControlRuntime | undefined;

function currentRuntime(
  scope: PluginDataScopeHandle | undefined,
  runtimeForScope: RuntimeForScope,
): readonly [PluginDataScopeHandle, MonitorControlRuntime] {
  if (scope === undefined) {
    throw new Error('外部 Agent 监控控制面缺少用户作用域。');
  }
  scope.assertActive();
  const runtime = runtimeForScope(scope);
  if (runtime === undefined) {
    throw new Error('外部 Agent 任务运行时当前不可用。');
  }
  return [scope, runtime];
}

function assertCurrent(
  scope: PluginDataScopeHandle,
  runtime: MonitorControlRuntime,
  runtimeForScope: RuntimeForScope,
): void {
  scope.assertActive();
  if (runtimeForScope(scope) !== runtime) {
    throw new Error('外部 Agent 任务运行时已换代。');
  }
}

function queryOf(params: Record<string, unknown>): MonitorQuery {
  return {
    ...(typeof params.epoch === 'string' ? { epoch: params.epoch } : {}),
    ...(typeof params.after === 'number' ? { after: params.after } : {}),
    ...(typeof params.cursor === 'string' ? { cursor: params.cursor } : {}),
    ...(typeof params.limit === 'number' ? { limit: params.limit } : {}),
  };
}

export function createExternalMonitorControl(runtimeForScope: RuntimeForScope) {
  return controlContribution(
    [EXTERNAL_MONITOR_METHOD],
    async (context, method, params) => {
      if (method !== EXTERNAL_MONITOR_METHOD) {
        throw new Error('不支持的外部 Agent 监控操作。');
      }
      const workspaceId =
        params.workspaceId === undefined
          ? context.workspaceId
          : requiredString(params, 'workspaceId');
      if (workspaceId === undefined) {
        throw new Error('请先选择工作区。');
      }
      const [scope, runtime] = currentRuntime(context.userScope, runtimeForScope);
      await runtime.ready;
      assertCurrent(scope, runtime, runtimeForScope);
      const snapshot = await runtime.readMonitor(workspaceId, queryOf(params));
      assertCurrent(scope, runtime, runtimeForScope);
      return snapshot;
    },
    { dataScope: 'user' },
  );
}

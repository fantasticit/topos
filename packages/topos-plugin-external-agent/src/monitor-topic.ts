import { topicContribution, type PluginDataScopeHandle } from '@topos/plugin-node-api';

import type { ExternalMonitorChange } from './monitor-change-feed.js';

export const EXTERNAL_MONITOR_TOPIC = 'external-agent.monitor.changed';

interface MonitorTopicRuntime {
  subscribeMonitor(
    cursor: string | undefined,
    signal: AbortSignal,
  ): AsyncIterable<ExternalMonitorChange>;
}

type RuntimeForScope = (scope: PluginDataScopeHandle) => MonitorTopicRuntime | undefined;

function currentRuntime(
  scope: PluginDataScopeHandle | undefined,
  runtimeForScope: RuntimeForScope,
): readonly [PluginDataScopeHandle, MonitorTopicRuntime] {
  if (scope === undefined) {
    throw new Error('外部 Agent 监控主题缺少用户作用域。');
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
  runtime: MonitorTopicRuntime,
  runtimeForScope: RuntimeForScope,
): void {
  scope.assertActive();
  if (runtimeForScope(scope) !== runtime) {
    throw new Error('外部 Agent 任务运行时已换代。');
  }
}

export function createExternalMonitorTopic(runtimeForScope: RuntimeForScope) {
  return topicContribution(
    async (context, request) => {
      const [scope, runtime] = currentRuntime(context.userScope, runtimeForScope);
      const stream = runtime.subscribeMonitor(request.cursor, request.signal);
      assertCurrent(scope, runtime, runtimeForScope);
      return (async function* () {
        for await (const event of stream) {
          assertCurrent(scope, runtime, runtimeForScope);
          yield event;
        }
      })();
    },
    { dataScope: 'user' },
  );
}

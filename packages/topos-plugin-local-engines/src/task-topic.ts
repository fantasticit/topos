import { topicContribution, type PluginDataScopeHandle } from '@topos/plugin-node-api';

import type { LocalEnginesTaskChange } from './task-change-feed.js';

/** 本插件的任务一变就发一次失效（与清单 `declares.topics` 一致）；界面据它重读。 */
export const LOCAL_ENGINES_TASKS_TOPIC = 'local-engines.tasks.changed';

interface TaskTopicRuntime {
  subscribeTaskChanges(
    cursor: string | undefined,
    signal: AbortSignal,
  ): AsyncIterable<LocalEnginesTaskChange>;
}

type RuntimeForScope = (scope: PluginDataScopeHandle) => TaskTopicRuntime | undefined;

function currentRuntime(
  scope: PluginDataScopeHandle | undefined,
  runtimeForScope: RuntimeForScope,
): readonly [PluginDataScopeHandle, TaskTopicRuntime] {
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
  runtime: TaskTopicRuntime,
  runtimeForScope: RuntimeForScope,
): void {
  scope.assertActive();
  if (runtimeForScope(scope) !== runtime) {
    throw new Error('外部 Agent 任务运行时已换代。');
  }
}

export function createTaskTopic(runtimeForScope: RuntimeForScope) {
  return topicContribution(
    async (context, request) => {
      const [scope, runtime] = currentRuntime(context.userScope, runtimeForScope);
      const stream = runtime.subscribeTaskChanges(request.cursor, request.signal);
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

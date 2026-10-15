import type {
  WorkExecutorProvider,
  WorkExecutorProviderContext,
  WorkItem,
} from '@topos/plugin-work';

import { subagentRegistryFor } from './runtime.js';
import type { SubagentRegistry } from './registry.js';
import { SUBAGENT_ASSIGNEE_KIND, subagentParamsOf } from './types.js';

function matchesRunningSubagent(item: WorkItem, registry: SubagentRegistry | undefined): boolean {
  const params = subagentParamsOf(item.assignee);
  if (params === undefined) {
    return false;
  }
  return registry?.isRunning(item) ?? false;
}

/**
 * 子代理由自己的工具在建账时直接启动；执行槽负责把工作树上的取消传回同一份运行账本。
 * `start` 被调用说明有人绕过 owner 工具伪造了 pending→in_progress，必须 fail-closed。
 */
export function createSubagentWorkExecutorProvider(
  registryFor: (run: WorkExecutorProviderContext['run']) => SubagentRegistry | undefined,
): WorkExecutorProvider {
  return Object.freeze({
    create({ run }: WorkExecutorProviderContext) {
      return Object.freeze({
        executors: Object.freeze({
          [SUBAGENT_ASSIGNEE_KIND]: {
            start() {
              throw new Error('子代理工作项必须由 subagent_start 创建并启动。');
            },
            isRunning: (item: WorkItem) => matchesRunningSubagent(item, registryFor(run)),
            async cancel(item: WorkItem, reason: string) {
              const registry = registryFor(run);
              if (matchesRunningSubagent(item, registry)) {
                await registry?.interrupt(item.id, 'parent', reason);
              }
            },
          },
        }),
        async dispose() {
          await registryFor(run)?.interruptAll('parent', '运行已关闭');
        },
      });
    },
  });
}

export const subagentWorkExecutorProvider: WorkExecutorProvider =
  createSubagentWorkExecutorProvider(subagentRegistryFor);

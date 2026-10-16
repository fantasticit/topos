import type {
  WorkExecutorProvider,
  WorkExecutorProviderContext,
  WorkItem,
} from '@topos/plugin-work';

import type { SubagentAdopter } from './adopt.js';
import { subagentAdopterFor, subagentRegistryFor } from './runtime.js';
import type { SubagentRegistry } from './registry.js';
import { SUBAGENT_ASSIGNEE_KIND, subagentParamsOf } from './types.js';

type RunOf = WorkExecutorProviderContext['run'];

function matchesRunningSubagent(item: WorkItem, registry: SubagentRegistry | undefined): boolean {
  const params = subagentParamsOf(item.assignee);
  if (params === undefined) {
    return false;
  }
  return registry?.isRunning(item) ?? false;
}

/**
 * 子代理这一支的工作项执行体。
 *
 * `subagent_start` 建出来就是进行中的项不经过这里（派发层只认「这一次进入」）；
 * 走到 `start` 的是**别处建好、再推进到进行中**的专家项（流程 `[专家:x]` 那一步），
 * 由本次运行的接手器起专家去做、收尾时把结论交回同一本账（`adopt.ts`）。
 * 子代理面没装时接手器缺席，`start` 抛错，由派发层报 `start-failed` 并回滚。
 */
export function createSubagentWorkExecutorProvider(
  registryFor: (run: RunOf) => SubagentRegistry | undefined,
  adopterFor: (run: RunOf) => SubagentAdopter | undefined = () => undefined,
): WorkExecutorProvider {
  return Object.freeze({
    create({ run }: WorkExecutorProviderContext) {
      return Object.freeze({
        executors: Object.freeze({
          [SUBAGENT_ASSIGNEE_KIND]: {
            async start(item: WorkItem) {
              const adopt = adopterFor(run);
              if (adopt === undefined) {
                throw new Error('本次运行没有可用的专家执行环境，该项从未开始执行。');
              }
              await adopt(item);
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
  createSubagentWorkExecutorProvider(subagentRegistryFor, subagentAdopterFor);

import type {
  WorkExecutorProvider,
  WorkExecutorProviderContext,
  WorkItem,
} from '@topos/plugin-work';

import { subagentRegistryFor } from './runtime.js';
import { SUBAGENT_ASSIGNEE_KIND } from './types.js';

/**
 * 子代理由自己的工具在建账时直接启动；执行槽负责把工作树上的取消传回同一份运行账本。
 * `start` 被调用说明有人绕过 owner 工具伪造了 pending→in_progress，必须 fail-closed。
 */
export const subagentWorkExecutorProvider: WorkExecutorProvider = Object.freeze({
  create({ run }: WorkExecutorProviderContext) {
    return Object.freeze({
      executors: Object.freeze({
        [SUBAGENT_ASSIGNEE_KIND]: {
          start() {
            throw new Error('子代理工作项必须由 subagent_start 创建并启动。');
          },
          async cancel(item: WorkItem, reason: string) {
            await subagentRegistryFor(run)?.interrupt(item.id, 'parent', reason);
          },
        },
      }),
      async dispose() {
        await subagentRegistryFor(run)?.interruptAll('parent', '运行已关闭');
      },
    });
  },
});

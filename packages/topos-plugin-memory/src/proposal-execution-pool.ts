import { createBackgroundLifecycle } from '@topos/plugin-node-api';
import type { WorkItem } from '@topos/plugin-work';

import { sameMemoryWorkAttempt } from './memory-work-attempt.js';

interface MemoryProposalExecution {
  readonly signal: AbortSignal;
  abort(reason: Error): void;
  release(): void;
}

export interface MemoryProposalExecutionPool {
  readonly lifecycle: ReturnType<typeof createBackgroundLifecycle>;
  start(item: WorkItem): MemoryProposalExecution | undefined;
  isRunning(item: WorkItem): boolean;
  wait(item: WorkItem): Promise<void>;
  cancel(item: WorkItem, reason: Error): void;
  cancelAll(reason: Error): void;
  assertOpen(): void;
  close(reason: Error): void;
}

/** 插件 generation 内所有运行共享；settled 边界让下一轮 recovery 确定性接管。 */
export function createMemoryProposalExecutionPool(): MemoryProposalExecutionPool {
  let closedReason: Error | undefined;
  const entries = new Map<
    string,
    {
      readonly item: WorkItem;
      readonly controller: AbortController;
      readonly settled: Promise<void>;
      readonly settle: () => void;
    }
  >();
  const lifecycle = createBackgroundLifecycle(() => entries.size > 0);
  return {
    lifecycle,
    start(item) {
      if (lifecycle.frozen) {
        throw new Error('应用正在准备退出。请取消退出后重试。');
      }
      if (closedReason !== undefined || entries.has(item.id)) {
        return undefined;
      }
      const controller = new AbortController();
      let settle!: () => void;
      const settled = new Promise<void>((resolve) => {
        settle = resolve;
      });
      entries.set(item.id, { item: structuredClone(item), controller, settled, settle });
      return {
        signal: controller.signal,
        abort: (reason) => controller.abort(reason),
        release: () => {
          if (entries.get(item.id)?.controller === controller) {
            entries.get(item.id)?.settle();
            entries.delete(item.id);
          }
        },
      };
    },
    isRunning(item) {
      const entry = entries.get(item.id);
      return entry !== undefined && sameMemoryWorkAttempt(entry.item, item);
    },
    wait(item) {
      const entry = entries.get(item.id);
      return entry !== undefined && sameMemoryWorkAttempt(entry.item, item)
        ? entry.settled
        : Promise.resolve();
    },
    cancel(item, reason) {
      const entry = entries.get(item.id);
      if (entry !== undefined && sameMemoryWorkAttempt(entry.item, item)) {
        entry.controller.abort(reason);
      }
    },
    cancelAll(reason) {
      for (const entry of entries.values()) {
        entry.controller.abort(reason);
      }
    },
    assertOpen() {
      if (closedReason !== undefined) {
        throw closedReason;
      }
    },
    close(reason) {
      closedReason ??= reason;
      for (const entry of entries.values()) {
        entry.controller.abort(closedReason);
      }
    },
  };
}

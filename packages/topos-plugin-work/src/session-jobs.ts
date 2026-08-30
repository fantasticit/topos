import {
  createJobManager,
  type JobManager,
  type JobManagerOptions,
  type RunningJob,
} from './job.js';
import type { WorkItem } from './types.js';

export const WORK_JOBS_SERVICE = '@topos/plugin-work.jobs';

export interface SessionJobPool {
  start(item: WorkItem, options: JobManagerOptions): RunningJob;
  cancel(workId: string): boolean;
  inFlight(): readonly string[];
  dispose(): Promise<void>;
}

/** 作业活过运行，只有其会话释放时才取消并等待结局写回。 */
export function createSessionJobPool(): SessionJobPool {
  const active = new Map<
    string,
    { readonly manager: JobManager; readonly settled: Promise<void> }
  >();
  let disposed = false;
  return {
    start(item, options) {
      if (disposed) {
        throw new Error('会话已释放，不能启动后台作业。');
      }
      if (active.has(item.id)) {
        throw new Error(`工作项 ${item.id} 已有后台作业运行。`);
      }
      let settled!: () => void;
      const done = new Promise<void>((resolve) => {
        settled = resolve;
      });
      const manager = createJobManager({
        ...options,
        async onFinished(outcome) {
          try {
            await options.onFinished(outcome);
          } finally {
            active.delete(item.id);
            settled();
          }
        },
      });
      active.set(item.id, { manager, settled: done });
      try {
        return manager.start(item);
      } catch (error) {
        active.delete(item.id);
        settled();
        throw error;
      }
    },
    cancel: (workId) => active.get(workId)?.manager.cancel(workId) ?? false,
    inFlight: () => [...active.keys()],
    async dispose() {
      disposed = true;
      const pending = [...active.values()];
      for (const entry of pending) {
        entry.manager.cancelAll();
      }
      await Promise.all(pending.map((entry) => entry.settled));
    },
  };
}

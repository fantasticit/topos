/**
 * 级联取消要**真的把进程掐掉**（`topos-work-tree` tasks 9.9）。
 *
 * 终态不变量落地之后，把一个父项标成 `cancelled` / `failed` 会把整棵同域子树一并收尾。
 * 但状态是状态，进程是进程：那棵子树里若有 `assignee.kind === 'job'` 的项正跑着一条命令，
 * **只改状态等于「账上写着取消了、CPU 还在烧」**——而这恰恰是 P5 §5.2 用变异检验守住的
 * 那条性质在一条新路径上漏掉。
 *
 * 做成**装饰器**而不是塞进 `applyWorkOperation`：后者是纯函数，一旦让它去中止进程，
 * 「同参两次结果逐字相同」就不成立了，而那条性质是整棵树可预演、可重放的地基。
 * 判定留在纯函数里（它交出 `cascaded` 这份机器可读的标识清单），副作用留在这一层。
 */
import type { JobManager } from './job.js';
import type { WorkApplyResult, WorkOperation, WorkStore } from './types.js';

export interface CancelOnCascadeOptions {
  readonly store: WorkStore;
  readonly jobs: JobManager;
  /**
   * 中止失败时的去处。**不给即静默吞掉**——不推荐：一次没掐掉的进程会一直烧下去，
   * 而没有出口的话没人会知道。
   */
  readonly onError?: ((workId: string, error: unknown) => void) | undefined;
}

/**
 * 包一层 `WorkStore`：写入成功后，把这一批**被级联收尾**的项对应的在跑作业掐掉。
 *
 * 三条取舍：
 *
 *  1. **落盘成功之后才掐。** 反过来的话，一次被拒的操作会留下一堆已经被杀的进程，
 *     而树上什么都没变——那是最难排查的一种不一致。
 *  2. **只认 `cascaded`，不认 `changed`。** 后者包含调用方自己那次显式改动；用户手动把
 *     一个作业项标成 `cancelled` 时，掐进程是 `work_update` 那条路该做的事，
 *     不该由本层越俎代庖（它看不见调用者的意图）。
 *  3. **掐不掉不让写入失败。** 写入已经成功了，此刻抛错只会让调用方以为整批没生效，
 *     从而重试一次已经落盘的操作。失败经 `onError` 如实报出去。
 */
export function cancelJobsOnCascade(options: CancelOnCascadeOptions): WorkStore {
  const { store, jobs } = options;
  return {
    load: () => store.load(),
    async apply(operations: readonly WorkOperation[]): Promise<WorkApplyResult> {
      const result = await store.apply(operations);
      if (!result.ok) {
        return result;
      }
      for (const workId of result.cascaded ?? []) {
        try {
          jobs.cancel(workId);
        } catch (error) {
          options.onError?.(workId, error);
        }
      }
      return result;
    },
  };
}

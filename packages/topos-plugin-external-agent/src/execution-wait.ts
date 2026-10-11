import type { ExternalTask, ExternalTaskStatus } from './task-types.js';
import type { TaskRepository } from './task-repository.js';
import type { ActiveExternalExecution, ExternalWorkExecutionMap } from './work-execution.js';

/** 外部任务各入口等待在途执行（`active.done` 等）的有界等待：按信号中止，或按上限收尾。 */

/** 审阅入口等执行体收尾的上限；超过仍按「正在执行」拒绝，不无限挂起审阅请求。 */
export const REVIEW_SETTLE_LIMIT_MS = 5_000;

const SETTLED: ReadonlySet<ExternalTaskStatus> = new Set([
  'completed',
  'failed',
  'cancelled',
  'interrupted',
]);

/**
 * 执行体先把终态写进任务文档（对外即可见「已完成」），之后才结算工作项、续排队列、
 * 跑 `afterInstruction`，最后才从 `active` 摘掉自己。这段收尾窗口里的审阅不该被当成
 * 「仍在运行」拒绝：返回值是该等的收尾；真正运行中、或队列还有指令的任务返回
 * `undefined`，由调用方照原守卫立即拒绝。
 */
export function settlingExecution(
  task: ExternalTask,
  active: ActiveExternalExecution | undefined,
): Promise<void> | undefined {
  if (active === undefined || task.queue.length > 0 || !SETTLED.has(task.status)) {
    return undefined;
  }
  return active.done;
}

/**
 * 等收尾结束、到达上限或调用方中止，三者先到者为准；收尾自身的失败由执行路径记录，这里不重抛。
 * 中止只结束等待，是否拒绝由调用方按信号裁决（见 `settledReviewTarget`）。
 */
export async function awaitSettling(
  done: Promise<void>,
  limitMs: number,
  signal?: AbortSignal,
): Promise<void> {
  if (signal?.aborted === true) {
    return;
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stop!: () => void;
  const limit = new Promise<void>((resolve) => {
    stop = resolve;
    timer = setTimeout(resolve, limitMs);
  });
  signal?.addEventListener('abort', stop, { once: true });
  try {
    await Promise.race([done.catch(() => undefined), limit]);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', stop);
  }
}

/**
 * 读取审阅目标：终态已落盘但执行体仍在收尾时，先等收尾（有上限）再重读，交给原守卫裁决。
 * 调用方中止（如客户端断开）时立即停止等待并按中止原因拒绝，不空等满上限。
 */
export async function settledReviewTarget(
  repository: TaskRepository,
  active: Pick<ExternalWorkExecutionMap<ActiveExternalExecution>, 'get'>,
  id: string,
  owner: string,
  workspaceId: string | undefined,
  signal?: AbortSignal,
): Promise<ExternalTask> {
  const task = await repository.get(id, owner, workspaceId);
  const settling = settlingExecution(task, active.get(id));
  if (settling === undefined) {
    return task;
  }
  await awaitSettling(settling, REVIEW_SETTLE_LIMIT_MS, signal);
  signal?.throwIfAborted();
  return repository.get(id, owner, workspaceId);
}

/** 等在途执行结束，或调用方信号中止，二者先到者为准。 */
export async function waitOrAbort(done: Promise<void>, signal: AbortSignal): Promise<void> {
  let resolve!: () => void;
  const aborted = new Promise<void>((finish) => {
    resolve = finish;
  });
  signal.addEventListener('abort', resolve, { once: true });
  try {
    if (signal.aborted) {
      return;
    }
    await Promise.race([done, aborted]);
  } finally {
    signal.removeEventListener('abort', resolve);
  }
}

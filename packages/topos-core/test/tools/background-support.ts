/**
 * 后台进程用例的共用替身与等待器。
 *
 * **没有一个固定墙钟 `sleep`**：这条链全是异步与进程生命周期，「睡 N 毫秒再断言」
 * 在并行跑的机器上必然偶发（仓规 `coding-standards.md` §1.7）。等待一律写成
 * {@link until}——`setTimeout` 只当轮询的 tick 用。
 */
import type { ProcessRunRequest, ProcessRunResult, ProcessRunner } from '@/tools';

const IDLE: ProcessRunResult = {
  exitCode: 0,
  outputTruncated: false,
  stderr: '',
  stdout: '',
  timedOut: false,
};

/** 轮询到条件成立为止。到点还不成立就抛——**不许静默地放过一次没发生的事**。 */
export async function until(
  condition: () => boolean,
  what: string,
  timeoutMs = 5_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) {
      throw new Error(`等了 ${String(timeoutMs)}ms，${what} 仍未发生。`);
    }
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 5);
    });
  }
}

/** 同 {@link until}，但条件本身要 `await`（例如"再调一次工具看看"）。 */
export async function untilAsync(
  condition: () => Promise<boolean>,
  what: string,
  timeoutMs = 10_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await condition())) {
    if (Date.now() > deadline) {
      throw new Error(`等了 ${String(timeoutMs)}ms，${what} 仍未发生。`);
    }
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 20);
    });
  }
}

export interface PendingRunner {
  readonly runner: ProcessRunner;
  /** 每次 `run` 的入参。断言「启动的是包装后的 argv」与「压根没启动」都靠它。 */
  readonly seen: ProcessRunRequest[];
  /** 让最后起的那条进程吐一段输出。 */
  emit(text: string): void;
  /** 让最后起的那条进程自己收场。 */
  exit(result?: Partial<ProcessRunResult>): void;
}

/**
 * **受控的长驻运行器**：进程不自己结束，输出由用例推进，收场由用例决定。
 *
 * 中止信号如实照做（收场时 `exitCode` 为空、带信号、`timedOut` 为假）——这一条
 * 是「被杀」与「失败了」分得开的前提，替身在这里说谎的话用例守的就不是那条性质。
 */
export function pendingRunner(): PendingRunner {
  const seen: ProcessRunRequest[] = [];
  const settlers: ((result: ProcessRunResult) => void)[] = [];
  return {
    seen,
    runner: {
      run(request: ProcessRunRequest): Promise<ProcessRunResult> {
        seen.push(request);
        return new Promise<ProcessRunResult>((resolve) => {
          settlers.push(resolve);
          request.signal?.addEventListener(
            'abort',
            () => {
              resolve({ ...IDLE, exitCode: null, signal: 'SIGKILL' });
            },
            { once: true },
          );
        });
      },
    },
    emit(text: string): void {
      seen.at(-1)?.onOutput?.(text);
    },
    exit(result: Partial<ProcessRunResult> = {}): void {
      settlers.at(-1)?.({ ...IDLE, ...result });
    },
  };
}

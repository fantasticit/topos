import type { LoopRunResult } from '@topos/core';

type RunOutcome = Pick<LoopRunResult, 'status' | 'error' | 'rawStopReason'>;

/** 把循环的六态结果收敛成状态信封的失败原因；只有 `ok` 没有原因。 */
export function runFailureReason(result: RunOutcome): string | undefined {
  switch (result.status) {
    case 'ok':
      return undefined;
    case 'error':
      return nonEmpty(result.error?.message) ?? '运行以错误结束。';
    case 'interrupted':
      return '运行已中止。';
    case 'max_turns':
      return '轮数预算已耗尽，任务未完成。';
    case 'truncated':
      return '模型输出达到长度上限，任务未完整结束。';
    case 'unknown_stop': {
      const raw = nonEmpty(result.rawStopReason);
      return raw === undefined
        ? '端点返回了无法识别的结束原因。'
        : `端点返回了无法识别的结束原因：${raw}`;
    }
  }
}

/**
 * 这一轮是**被叫停的**，不是它自己失败的。
 *
 * `LoopRunResult.interrupted` 只有一个来源：宿主主动掐断当前这一轮——用户按下停止
 * （`interruptSession` → `abortCurrentRun`）或归档一条还活着的会话。两者都是用户
 * 此刻亲手做的事，而**把它报成失败，是在向一个正看着屏幕的人报告一件他自己做的事**。
 *
 * **它不是"中止"的全部来源。** 另外三处在 `run-queue.ts`：用户撤下还在排队的话时
 * 相位直接从 `queued` 落回 `idle`，压根没有 `LoopRunResult`，那三处各自把标记写死。
 * 还有一处够不着——`startPreparedAgent` 的 `.catch`（`agent.start()` 抛而不是返回
 * `interrupted`）与 `reportUnstarted`（装配途中会话被归档）都只拿得到一个 `Error`，
 * 那时仍旧报「任务失败」。已知口子，记在 change 的 tasks.md 里。
 *
 * 与 `runFailureReason` 分成两个函数、而不是让原因返回 `undefined`：那句
 * 「运行已中止。」本身没有错，它只是不该被读成失败。桌面壳据此决定弹不弹通知，
 * 少了这一格它只能在「任务失败」与「任务已完成」之间二选一——两句都是假话。
 */
export function runWasStopped(result: RunOutcome): boolean {
  return result.status === 'interrupted';
}

function nonEmpty(value: string | undefined): string | undefined {
  const normalized = value?.trim();
  return normalized === '' ? undefined : normalized;
}

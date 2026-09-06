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

function nonEmpty(value: string | undefined): string | undefined {
  const normalized = value?.trim();
  return normalized === '' ? undefined : normalized;
}

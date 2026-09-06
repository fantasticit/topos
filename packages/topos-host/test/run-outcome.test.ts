import { describe, expect, it } from 'vitest';

import { runFailureReason, runWasStopped } from '@/run-outcome.js';

describe('运行结果到状态原因', () => {
  it('只有正常完成不携带失败原因', () => {
    expect(runFailureReason({ status: 'ok', error: undefined, rawStopReason: undefined })).toBe(
      undefined,
    );
    for (const status of [
      'error',
      'interrupted',
      'max_turns',
      'truncated',
      'unknown_stop',
    ] as const) {
      expect(runFailureReason({ status, error: undefined, rawStopReason: undefined })).toEqual(
        expect.any(String),
      );
    }
  });

  /**
   * **用户自己按的停止不是失败。**
   *
   * 状态信封只带得动一句原因，而中止与失败都有话说；桌面壳只看"有没有原因"就会把
   * 用户刚按下的停止弹成「任务失败」。这一格是那个区别唯一的载体。
   */
  it('只有被叫停的那一档标记为中止', () => {
    expect(
      runWasStopped({ status: 'interrupted', error: undefined, rawStopReason: undefined }),
    ).toBe(true);
    for (const status of ['ok', 'error', 'max_turns', 'truncated', 'unknown_stop'] as const) {
      expect(runWasStopped({ status, error: undefined, rawStopReason: undefined })).toBe(false);
    }
  });

  it('错误结果保留底层错误原因', () => {
    expect(
      runFailureReason({
        status: 'error',
        error: { code: 'MODEL_CALL_FAILED', message: '端点连接失败', retryable: true },
        rawStopReason: undefined,
      }),
    ).toBe('端点连接失败');
  });
});

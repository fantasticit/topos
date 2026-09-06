import { describe, expect, it } from 'vitest';

import { runFailureReason } from '@/run-outcome.js';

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

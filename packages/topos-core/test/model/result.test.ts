import { describe, expect, it } from 'vitest';

import { accumulateUsage, parseUsage, resolveRunStop } from '@/model/result';
import { isModelError } from '@/model/types';
import { emptyUsage, isSuccessfulRun } from '@/protocol/events';

import { usage } from './support';

describe('model/result 用量', () => {
  it('四项俱全时原样解析', () => {
    expect(parseUsage(usage({ inputTokens: 7 }))).toEqual({
      inputTokens: 7,
      outputTokens: 20,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    });
  });

  it('缺项、非数、负数、小数一律报错——静默置零会让成本归因整体作废', () => {
    const rejects = [
      undefined,
      null,
      { inputTokens: 1, outputTokens: 1, cacheReadTokens: 1 },
      { inputTokens: 1, outputTokens: 1, cacheReadTokens: 1, cacheWriteTokens: '2' },
      { inputTokens: -1, outputTokens: 1, cacheReadTokens: 1, cacheWriteTokens: 1 },
      { inputTokens: 1.5, outputTokens: 1, cacheReadTokens: 1, cacheWriteTokens: 1 },
      { inputTokens: Number.NaN, outputTokens: 1, cacheReadTokens: 1, cacheWriteTokens: 1 },
    ];

    const codes = rejects.map((value) => {
      try {
        parseUsage(value);
        return 'accepted';
      } catch (error: unknown) {
        return isModelError(error, 'MODEL_USAGE_MISSING') ? 'rejected' : 'wrong-code';
      }
    });

    expect(codes).toEqual(rejects.map(() => 'rejected'));
  });

  it('逐次汇总到运行级：四项相加，轮次加一，墙上时间不归本层管', () => {
    const total = emptyUsage();

    accumulateUsage(total, usage({ inputTokens: 100, cacheReadTokens: 10 }));
    accumulateUsage(total, usage({ inputTokens: 200, cacheWriteTokens: 30 }));

    expect(total).toEqual({
      inputTokens: 300,
      outputTokens: 40,
      cacheReadTokens: 10,
      cacheWriteTokens: 30,
      turns: 2,
      wallMs: 0,
    });
  });
});

describe('model/result 终止原因', () => {
  it('模型主动结束判为成功', () => {
    const stop = resolveRunStop({ stopReason: 'end_turn', turnsUsed: 3, maxTurns: 10 });

    expect(stop).toEqual({ status: 'ok', reason: 'end_turn' });
    expect(isSuccessfulRun(stop.status)).toBe(true);
  });

  it('达到最大轮数时终止原因是最大轮数，**不得**报告为正常结束', () => {
    const stop = resolveRunStop({ stopReason: 'tool_use', turnsUsed: 10, maxTurns: 10 });

    expect(stop).toEqual({ status: 'max_turns', reason: 'max_turns' });
    expect(isSuccessfulRun(stop.status)).toBe(false);
  });

  it('恰好在最后一轮自己收尾的仍是正常结束——预算用完不等于没做完', () => {
    expect(resolveRunStop({ stopReason: 'end_turn', turnsUsed: 10, maxTurns: 10 })).toEqual({
      status: 'ok',
      reason: 'end_turn',
    });
  });

  it('轮次未耗尽却还欠着工具调用——循环提前收摊，是错误不是成功', () => {
    expect(resolveRunStop({ stopReason: 'tool_use', turnsUsed: 2, maxTurns: 10 })).toEqual({
      status: 'error',
      reason: 'unfinished_tools',
    });
  });

  it('输出长度上限截断自成一态：既不是正常结束，也不混进错误', () => {
    const stop = resolveRunStop({ stopReason: 'max_output_tokens', turnsUsed: 1, maxTurns: 10 });

    // 混进 ok 会让半截答案被判为通过；混进 error 会让一次本可续写的运行被推倒重来。
    expect(stop).toEqual({ status: 'truncated', reason: 'max_output_tokens' });
    expect(isSuccessfulRun(stop.status)).toBe(false);
  });

  it('截断优先于轮数耗尽：轮次也用完时仍报截断，因为它才是模型停下的真实原因', () => {
    expect(
      resolveRunStop({ stopReason: 'max_output_tokens', turnsUsed: 10, maxTurns: 10 }).status,
    ).toBe('truncated');
  });

  it('中止与失败各归各位，且优先于模型侧的终止原因', () => {
    expect(
      resolveRunStop({ stopReason: 'end_turn', turnsUsed: 1, maxTurns: 10, interrupted: true }),
    ).toEqual({ status: 'interrupted', reason: 'interrupted' });
    expect(resolveRunStop({ turnsUsed: 1, maxTurns: 10, failed: true })).toEqual({
      status: 'error',
      reason: 'error',
    });
  });

  it('模型拒答与停止序列都是模型主动收尾', () => {
    expect(resolveRunStop({ stopReason: 'refusal', turnsUsed: 1, maxTurns: 5 }).status).toBe('ok');
    expect(resolveRunStop({ stopReason: 'stop_sequence', turnsUsed: 1, maxTurns: 5 }).status).toBe(
      'ok',
    );
  });

  it('压根没有终止原因时不猜成功——轮次耗尽记最大轮数，否则记错误', () => {
    expect(resolveRunStop({ turnsUsed: 10, maxTurns: 10 }).status).toBe('max_turns');
    expect(resolveRunStop({ turnsUsed: 1, maxTurns: 10 }).status).toBe('error');
  });
});

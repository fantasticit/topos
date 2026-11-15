import { describe, expect, it } from 'vitest';

import { emptyStats, foldStats, mergeStats, rankOf, totalOf } from '@/observability/stats';

import {
  assistantMessage,
  at,
  log,
  runModel,
  runSettled,
  toolCall,
  toolResult,
  turnEnded,
  turnStarted,
  usage,
  userMessage,
} from './log-fixture';

describe('foldStats：从一份会话日志重建数字', () => {
  it('逐项数得出会话、轮次、消息、工具、模型与 token', () => {
    const stats = foldStats(
      log(
        runModel('r1', 'gpt-5', 'profile-a'),
        turnStarted(at('2026-03-01T10:00:00Z')),
        userMessage('先看看目录'),
        assistantMessage({
          toolCalls: [toolCall('c1', 'Bash'), toolCall('c2', 'Inspect', { name: 'catalog' })],
        }),
        toolResult({ callId: 'c1', name: 'Bash' }),
        toolResult({ callId: 'c2', name: 'Inspect' }),
        assistantMessage({ text: '看完了', toolCalls: [toolCall('c3', 'Bash')] }),
        toolResult({ callId: 'c3', name: 'Bash' }),
        turnEnded(at('2026-03-01T10:05:00Z')),
        runSettled({
          runId: 'r1',
          steps: 3,
          at: at('2026-03-01T10:05:00Z'),
          usage: usage({ inputTokens: 1200, outputTokens: 340, cacheReadTokens: 800 }),
        }),
      ),
    );

    expect(stats.sessions).toBe(1);
    expect(stats.turns).toBe(1);
    expect(stats.messages).toEqual({ user: 1, assistant: 2 });
    expect(stats.tokens).toEqual({
      runs: 1,
      inputTokens: 1200,
      outputTokens: 340,
      cacheReadTokens: 800,
      cacheWriteTokens: 0,
      since: at('2026-03-01T10:05:00Z'),
    });
    expect(stats.models).toEqual({
      'gpt-5': {
        model: 'gpt-5',
        runs: 1,
        settledRuns: 1,
        inputTokens: 1200,
        outputTokens: 340,
        cacheReadTokens: 800,
        cacheWriteTokens: 0,
      },
    });
    expect(stats.tools).toEqual({ Bash: 2, Inspect: 1 });
    expect(rankOf(stats.tools)).toEqual([
      { name: 'Bash', count: 2 },
      { name: 'Inspect', count: 1 },
    ]);
    expect(totalOf(stats.tools)).toBe(3);
  });

  it('失败按运行状态、运行错误码与工具错误码三处分开记，认不出的不猜', () => {
    const stats = foldStats(
      log(
        runModel('r1', 'gpt-5'),
        assistantMessage({ toolCalls: [toolCall('c1', 'Bash'), toolCall('c2', 'Bash')] }),
        toolResult({ callId: 'c1', name: 'Bash', isError: true, code: 'launch-failed' }),
        // 老日志：只有 isError，没有 code。**不许给它编一个分类。**
        toolResult({ callId: 'c2', name: 'Bash', isError: true }),
        runSettled({ runId: 'r1', status: 'error', errorCode: 'model.unavailable' }),
      ),
    );

    expect(stats.failures).toEqual({
      runStatuses: { error: 1 },
      runErrorCodes: { 'model.unavailable': 1 },
      toolErrorCodes: { 'launch-failed': 1 },
      failedToolCalls: 2,
    });
  });

  /*
   * 计错误码的判据是 `isError === true && code !== undefined`，与 `@topos/doctor` 的
   * `attributeSessionFailures` 逐字一致。
   *
   * 根在更上游：`ToolResult` 的类型允许 `{ ok: true, code }`，而 `loop/step.ts` 原样
   * 搬运。只看 `code` 的话，`FailureStats` 自己承认的那个差额（认得出错了、认不出错在
   * 哪一类）会**反号**——错误码之和比失败条数还多，那个数字没有任何解释。
   */
  it('没说自己是错误的工具结果不计错误码——口径与归因逐字一致', () => {
    const stats = foldStats(
      log(
        assistantMessage({ toolCalls: [toolCall('c1', 'Bash')] }),
        toolResult({ callId: 'c1', name: 'Bash', code: 'launch-failed' }),
      ),
    );

    expect(stats.failures.toolErrorCodes).toEqual({});
    expect(stats.failures.failedToolCalls).toBe(0);
  });

  it('错误码之和不超过失败条数——差额只许是「认不出错在哪一类」，不许反号', () => {
    const stats = foldStats(
      log(
        assistantMessage({
          toolCalls: [
            toolCall('c1', 'Bash'),
            toolCall('c2', 'Bash'),
            toolCall('c3', 'Read'),
            toolCall('c4', 'Read'),
          ],
        }),
        toolResult({ callId: 'c1', name: 'Bash', isError: true, code: 'launch-failed' }),
        // 认得出错了、认不出错在哪一类。
        toolResult({ callId: 'c2', name: 'Bash', isError: true }),
        // 没说自己是错误，却带着码：类型允许，宿主真搬得出来。
        toolResult({ callId: 'c3', name: 'Read', code: 'read-failed' }),
        toolResult({ callId: 'c4', name: 'Read', code: 'timeout' }),
      ),
    );

    expect(totalOf(stats.failures.toolErrorCodes)).toBeLessThanOrEqual(
      stats.failures.failedToolCalls,
    );
    expect(stats.failures.toolErrorCodes).toEqual({ 'launch-failed': 1 });
    expect(stats.failures.failedToolCalls).toBe(2);
  });

  it('一条 run.settled 都没有时，token 那一栏报的是「没有数据」而不是 0 消耗', () => {
    const stats = foldStats(log(runModel('r1', 'gpt-5'), userMessage('老日志里就没这条')));

    expect(stats.tokens.runs).toBe(0);
    expect(stats.tokens.since).toBeUndefined();
    expect(stats.models['gpt-5']).toEqual({
      model: 'gpt-5',
      runs: 1,
      settledRuns: 0,
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    });
  });

  it('空日志折出来就是合并的单位元', () => {
    expect(foldStats(log())).toEqual(emptyStats());
    expect(emptyStats().sessions).toBe(0);
  });
});

describe('时间轴只从轮次留痕来', () => {
  it('消息事件一个 at 都没有时，日历与最长时长照样算得出来', () => {
    const stats = foldStats(
      log(
        turnStarted(at('2026-03-01T09:00:00Z')),
        userMessage('我没有 at'),
        assistantMessage({ text: '我也没有' }),
        turnEnded(at('2026-03-01T09:30:00Z')),
        turnStarted(at('2026-03-02T09:00:00Z')),
        turnEnded(at('2026-03-02T09:10:00Z')),
      ),
    );

    expect(stats.calendar).toEqual({ '2026-03-01': 1, '2026-03-02': 1 });
    expect(stats.longestStreakDays).toBe(2);
    expect(stats.longestSessionMs).toBe(at('2026-03-02T09:10:00Z') - at('2026-03-01T09:00:00Z'));
  });

  it('消息事件带了别的日期的 at 也不进日历——时间轴只有轮次留痕这一个来源', () => {
    const stats = foldStats(
      log(
        turnStarted(at('2026-03-01T09:00:00Z')),
        userMessage('假的时刻', at('2026-07-20T09:00:00Z')),
        assistantMessage({ text: '也是假的', at: at('2026-07-21T09:00:00Z') }),
        turnEnded(at('2026-03-01T09:30:00Z')),
      ),
    );

    expect(stats.calendar).toEqual({ '2026-03-01': 1 });
    expect(stats.longestSessionMs).toBe(30 * 60 * 1000);
  });
});

describe('mergeStats：跨会话与跨工作区的折叠', () => {
  const a = foldStats(
    log(
      runModel('r1', 'gpt-5'),
      turnStarted(at('2026-03-01T09:00:00Z')),
      userMessage('一'),
      assistantMessage({ toolCalls: [toolCall('c1', 'Bash')] }),
      toolResult({ callId: 'c1', name: 'Bash', isError: true, code: 'launch-failed' }),
      turnEnded(at('2026-03-01T09:20:00Z')),
      runSettled({
        runId: 'r1',
        at: at('2026-03-01T09:20:00Z'),
        usage: usage({ inputTokens: 100, outputTokens: 10 }),
      }),
    ),
  );
  const b = foldStats(
    log(
      runModel('r2', 'gpt-5'),
      turnStarted(at('2026-03-03T09:00:00Z')),
      assistantMessage({ toolCalls: [toolCall('c2', 'Inspect', { name: 'catalog' })] }),
      turnEnded(at('2026-03-03T10:00:00Z')),
      runSettled({
        runId: 'r2',
        status: 'error',
        errorCode: 'model.unavailable',
        at: at('2026-02-20T09:00:00Z'),
        usage: usage({ inputTokens: 7, cacheWriteTokens: 3 }),
      }),
    ),
  );
  const c = foldStats(
    log(
      runModel('r3', 'claude-opus'),
      turnStarted(at('2026-03-02T09:00:00Z')),
      turnEnded(at('2026-03-02T09:05:00Z')),
      runSettled({
        runId: 'r3',
        at: at('2026-03-02T09:05:00Z'),
        usage: usage({ outputTokens: 55 }),
      }),
    ),
  );

  it('可结合：先合前两份与先合后两份逐字段相等', () => {
    expect(mergeStats(mergeStats(a, b), c)).toEqual(mergeStats(a, mergeStats(b, c)));
    expect(mergeStats(mergeStats(c, a), b)).toEqual(mergeStats(c, mergeStats(a, b)));
  });

  it('空统计是单位元，两边都是', () => {
    expect(mergeStats(a, emptyStats())).toEqual(a);
    expect(mergeStats(emptyStats(), a)).toEqual(a);
  });

  it('会话、轮次、token 与工具排行逐项相加', () => {
    const merged = mergeStats(mergeStats(a, b), c);

    expect(merged.sessions).toBe(3);
    expect(merged.turns).toBe(3);
    expect(merged.tokens.runs).toBe(3);
    expect(merged.tokens.inputTokens).toBe(107);
    expect(merged.tokens.outputTokens).toBe(65);
    expect(merged.tokens.cacheWriteTokens).toBe(3);
    expect(merged.models['gpt-5']?.runs).toBe(2);
    expect(merged.models['claude-opus']?.runs).toBe(1);
    expect(merged.tools).toEqual({ Bash: 1, Inspect: 1 });
    expect(merged.failures.runStatuses).toEqual({ ok: 2, error: 1 });
  });

  it('最长单次时长取两边更大的那个，不是相加', () => {
    expect(a.longestSessionMs).toBe(20 * 60 * 1000);
    expect(b.longestSessionMs).toBe(60 * 60 * 1000);
    expect(mergeStats(a, b).longestSessionMs).toBe(60 * 60 * 1000);
  });
});

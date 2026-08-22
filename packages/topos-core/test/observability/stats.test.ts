import { describe, expect, it } from 'vitest';

import { emptyStats, foldStats, mergeStats, rankOf, totalOf } from '@/observability/stats';

import {
  assistantMessage,
  at,
  log,
  runModel,
  runSettled,
  subagentReport,
  toolCall,
  toolResult,
  turnEnded,
  turnStarted,
  usage,
  userMessage,
} from './log-fixture';

/** 东八区。日界切在哪里是**参数**，不是硬编码——否则跨时区一律算错且不会有人发现。 */
const EAST_8 = 480;

describe('foldStats：从一份会话日志重建数字', () => {
  it('逐项数得出会话、轮次、消息、工具、技能、模型与 token', () => {
    const stats = foldStats(
      log(
        runModel('r1', 'gpt-5', 'profile-a'),
        turnStarted(at('2026-03-01T10:00:00Z')),
        userMessage('先看看目录'),
        assistantMessage({
          toolCalls: [toolCall('c1', 'Bash'), toolCall('c2', 'Skill', { name: 'brainstorming' })],
        }),
        toolResult({ callId: 'c1', name: 'Bash' }),
        toolResult({ callId: 'c2', name: 'Skill' }),
        assistantMessage({ text: '看完了', toolCalls: [toolCall('c3', 'Bash')] }),
        toolResult({ callId: 'c3', name: 'Bash' }),
        subagentReport({ subagentId: 's1', expert: 'researcher' }),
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
    expect(stats.tools).toEqual({ Bash: 2, Skill: 1 });
    expect(stats.skills).toEqual({ brainstorming: 1 });
    expect(stats.subagents).toEqual({ reports: 1, experts: { researcher: 1 } });
    expect(rankOf(stats.tools)).toEqual([
      { name: 'Bash', count: 2 },
      { name: 'Skill', count: 1 },
    ]);
    expect(totalOf(stats.tools)).toBe(3);
  });

  /*
   * **「技能表认的就是 `Skill` 工具自报的名字」那一条搬走了。**
   *
   * `stats.ts` 里那处刻意的重复（`SKILL_TOOL_NAME = 'Skill'`）还在，理由一字未改：
   * 本模块不该为了读一个名字去依赖工具层，那条依赖会把整个工具层拖进
   * `@topos/core/observability` 这个要求零运行时依赖的窄入口。
   *
   * 但守着它的那条用例不能留在 core 了——`createSkillTool` 随技能搬去了
   * `@topos/plugin-skill`，而 core 不许依赖插件（方向是反的）。它整条搬进了
   * `packages/topos-plugin-skill/test/stats-name.test.ts`：那边引 core 的
   * `foldStats` 与本包的工具，判据一个字没改（工具改名即红）。
   */

  it('技能的「已探索」是不同技能名的个数，「调用总数」是次数之和', () => {
    const stats = foldStats(
      log(
        assistantMessage({
          toolCalls: [
            toolCall('c1', 'Skill', { name: 'brainstorming' }),
            toolCall('c2', 'Skill', { name: 'brainstorming' }),
            toolCall('c3', 'Skill', { name: 'dataviz' }),
            toolCall('c4', 'Skill', { input: '不是合法入参' }),
          ],
        }),
      ),
    );

    expect(stats.skills).toEqual({ brainstorming: 2, dataviz: 1 });
    expect(Object.keys(stats.skills)).toHaveLength(2);
    expect(totalOf(stats.skills)).toBe(3);
    // 入参认不出技能名的那次仍然计进工具排行——它确实调用过。
    expect(stats.tools).toEqual({ Skill: 4 });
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

  it('起算日取最早一条 run.settled 的时刻，不是最晚也不是第一条日志', () => {
    const stats = foldStats(
      log(
        turnStarted(at('2026-01-01T00:00:00Z')),
        runSettled({ runId: 'r1', at: at('2026-03-05T00:00:00Z') }),
        runSettled({ runId: 'r2', at: at('2026-03-02T00:00:00Z') }),
        runSettled({ runId: 'r3', at: at('2026-03-09T00:00:00Z') }),
      ),
    );

    expect(stats.tokens.since).toBe(at('2026-03-02T00:00:00Z'));
    expect(stats.tokens.runs).toBe(3);
  });

  /**
   * **按天的 token 与按天的轮次是两条不同的曲线。**
   *
   * `calendar` 问"哪天开过工"（只认轮次留痕，D0），`tokenCalendar` 问"哪天烧得多"
   * ——一天开十轮小问答与一天跑一次长任务，前者一样、后者差两个数量级。界面上的
   * 用量热力图要的是后者。
   */
  it('token 按天记，与轮次那条日历各算各的', () => {
    const stats = foldStats(
      log(
        turnStarted(at('2026-03-02T01:00:00Z')),
        runSettled({
          runId: 'r1',
          at: at('2026-03-02T02:00:00Z'),
          usage: usage({ inputTokens: 100, outputTokens: 20 }),
        }),
        runSettled({
          runId: 'r2',
          at: at('2026-03-02T09:00:00Z'),
          usage: usage({ inputTokens: 5, outputTokens: 5 }),
        }),
        runSettled({
          runId: 'r3',
          at: at('2026-03-05T02:00:00Z'),
          usage: usage({ inputTokens: 1, outputTokens: 1 }),
        }),
      ),
    );

    // 同一天的两次合并成一格；另一天单独一格。
    expect(stats.tokenCalendar['2026-03-02']).toBe(130);
    expect(stats.tokenCalendar['2026-03-05']).toBe(2);
    // 轮次那条只有一格（只开过一轮），两条曲线互不干扰。
    expect(stats.calendar['2026-03-02']).toBe(1);
    expect(stats.calendar['2026-03-05']).toBeUndefined();
  });

  /**
   * **缓存读写不算进去**：那两笔的计价与"这天干了多少活"不是一回事，混进来会让
   * 一天反复命中缓存的会话看起来烧得很多。要看它们，`TokenStats` 那几栏还在。
   */
  it('缓存读写不进按天的 token', () => {
    const stats = foldStats(
      log(
        runSettled({
          runId: 'r1',
          at: at('2026-03-02T02:00:00Z'),
          usage: usage({
            inputTokens: 10,
            outputTokens: 5,
            cacheReadTokens: 900,
            cacheWriteTokens: 80,
          }),
        }),
      ),
    );

    expect(stats.tokenCalendar['2026-03-02']).toBe(15);
    expect(stats.tokens.cacheReadTokens).toBe(900);
  });

  /** 合并是逐键相加——跨会话、跨工作区的那份总账靠它拼起来。 */
  it('两份日志的按天 token 逐键相加', () => {
    const left = foldStats(
      log(
        runSettled({
          runId: 'r1',
          at: at('2026-03-02T02:00:00Z'),
          usage: usage({ inputTokens: 10 }),
        }),
      ),
    );
    const right = foldStats(
      log(
        runSettled({
          runId: 'r2',
          at: at('2026-03-02T20:00:00Z'),
          usage: usage({ outputTokens: 7 }),
        }),
      ),
    );

    expect(mergeStats(left, right).tokenCalendar['2026-03-02']).toBe(17);
  });

  it('空日志折出来就是合并的单位元', () => {
    expect(foldStats(log())).toEqual(emptyStats());
    expect(emptyStats().sessions).toBe(0);
  });
});

describe('活动日历与连续天数', () => {
  it('连着三天各活动一次就是三天', () => {
    const stats = foldStats(
      log(
        turnStarted(at('2026-03-01T09:00:00Z')),
        turnStarted(at('2026-03-02T09:00:00Z')),
        turnStarted(at('2026-03-03T09:00:00Z')),
      ),
    );

    expect(stats.calendar).toEqual({ '2026-03-01': 1, '2026-03-02': 1, '2026-03-03': 1 });
    expect(stats.longestStreakDays).toBe(3);
  });

  it('中间断一天就断成两段，只报最长的那一段', () => {
    const stats = foldStats(
      log(
        turnStarted(at('2026-03-01T09:00:00Z')),
        turnStarted(at('2026-03-02T09:00:00Z')),
        // 3 月 3 日缺席
        turnStarted(at('2026-03-04T09:00:00Z')),
        turnStarted(at('2026-03-05T09:00:00Z')),
        turnStarted(at('2026-03-06T09:00:00Z')),
      ),
    );

    expect(stats.longestStreakDays).toBe(3);
  });

  it('同一天来五次仍然只算一天', () => {
    const stats = foldStats(
      log(
        turnStarted(at('2026-03-01T00:30:00Z')),
        turnStarted(at('2026-03-01T08:00:00Z')),
        turnStarted(at('2026-03-01T12:00:00Z')),
        turnStarted(at('2026-03-01T18:00:00Z')),
        turnStarted(at('2026-03-01T23:59:00Z')),
      ),
    );

    expect(stats.calendar).toEqual({ '2026-03-01': 5 });
    expect(stats.longestStreakDays).toBe(1);
  });

  it('跨月与跨年的日界照样连得上', () => {
    const stats = foldStats(
      log(
        turnStarted(at('2025-12-31T20:00:00Z')),
        turnStarted(at('2026-01-01T20:00:00Z')),
        turnStarted(at('2026-01-02T20:00:00Z')),
      ),
    );

    expect(Object.keys(stats.calendar)).toEqual(['2025-12-31', '2026-01-01', '2026-01-02']);
    expect(stats.longestStreakDays).toBe(3);
  });

  it('日界按给定时区切：同一组时刻在 UTC 下断档、在东八区下连成两天', () => {
    const records = log(
      turnStarted(at('2026-03-01T20:00:00Z')),
      turnStarted(at('2026-03-03T01:00:00Z')),
    );

    const utc = foldStats(records);
    expect(utc.calendar).toEqual({ '2026-03-01': 1, '2026-03-03': 1 });
    expect(utc.longestStreakDays).toBe(1);

    const east8 = foldStats(records, { timeZoneOffsetMinutes: EAST_8 });
    expect(east8.calendar).toEqual({ '2026-03-02': 1, '2026-03-03': 1 });
    expect(east8.longestStreakDays).toBe(2);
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
      assistantMessage({ toolCalls: [toolCall('c2', 'Skill', { name: 'dataviz' })] }),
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
      subagentReport({ subagentId: 's1', expert: 'reviewer' }),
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
    expect(merged.tools).toEqual({ Bash: 1, Skill: 1 });
    expect(merged.failures.runStatuses).toEqual({ ok: 2, error: 1 });
  });

  it('起算日取两边更早的那一个，不是先来的那一个', () => {
    // b 的运行结算得更早，却排在 a 后面合并。
    expect(mergeStats(a, b).tokens.since).toBe(at('2026-02-20T09:00:00Z'));
    expect(mergeStats(b, a).tokens.since).toBe(at('2026-02-20T09:00:00Z'));
  });

  it('连续天数在合并后重算：两份各自不连续的日志合起来连成一整段', () => {
    // a 是 3-01、b 是 3-03，各自都只有 1 天；c 补上 3-02，三份合起来才是 3 天。
    expect(a.longestStreakDays).toBe(1);
    expect(b.longestStreakDays).toBe(1);
    expect(c.longestStreakDays).toBe(1);
    expect(mergeStats(mergeStats(a, b), c).longestStreakDays).toBe(3);
  });

  it('最长单次时长取两边更大的那个，不是相加', () => {
    expect(a.longestSessionMs).toBe(20 * 60 * 1000);
    expect(b.longestSessionMs).toBe(60 * 60 * 1000);
    expect(mergeStats(a, b).longestSessionMs).toBe(60 * 60 * 1000);
  });
});

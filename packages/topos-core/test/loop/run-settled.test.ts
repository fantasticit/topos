/**
 * **一次运行怎么收的场、烧了多少，必须落进会话日志。**
 *
 * 这些数字一直都有——`run.finished` 这条 agent 事件里 `status` / `usage` /
 * `error` / `interruptedBy` 全是结构化的。但 agent 事件跑完就散了：重放一段历史时
 * 「那次花了多少、为什么停」答不出来，而账单与失败归因全建在这上面
 * （`topos-observability` D1）。
 *
 * 判据落在**日志里那条 `run.settled`** 上，不落在返回值上——返回值本来就有这些数字，
 * 断它等于什么都没测。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { runAgentLoop } from '@/loop/run';
import { ModelError } from '@/model/types';
import type { RunFinishedEvent } from '@/protocol/events';
import { deriveMessages } from '@/session/derive';
import type { RunSettledEvent, SessionEvent } from '@/session/types';

import {
  fakeTool,
  failingTool,
  makeLoopFixture,
  textStep,
  toolStep,
  userInput,
  type LoopFixture,
} from './support';

let fixture: LoopFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

function settledOf(events: readonly SessionEvent[]): readonly RunSettledEvent[] {
  return events.filter((event): event is RunSettledEvent => event.type === 'run.settled');
}

function finishedOf(f: LoopFixture): readonly RunFinishedEvent[] {
  return f.events.filter((event): event is RunFinishedEvent => event.type === 'run.finished');
}

describe('会话日志里的运行收场记录', () => {
  it('跑完一次运行，日志里恰好一条 run.settled，带着这次的运行标识与终态', async () => {
    fixture = await makeLoopFixture([toolStep([{ callId: 'c1', name: 'Probe' }]), textStep('好')]);

    const result = await runAgentLoop({
      runId: 'run-settled-ok',
      log: fixture.log,
      model: fixture.model,
      modelName: 'test-model',
      tools: [fakeTool({ name: 'Probe' })],
      toolContext: fixture.toolContext,
      events: fixture.sink,
      input: userInput('干活'),
    });

    const settled = settledOf(await fixture.records());
    // 恰好一条：多一条就无从判断哪条是这次运行的收场，少一条这次记账就整个没有。
    expect(settled).toHaveLength(1);
    expect(settled[0]?.runId).toBe('run-settled-ok');
    expect(settled[0]?.status).toBe('ok');
    expect(settled[0]?.steps).toBe(result.steps);
    // 用量是从 `LoopRunResult` 原样搬来的，不是在这里另算一份。
    expect(settled[0]?.usage).toEqual(result.usage);
    // 正常收场没有失败码，也没人掐它——两个字段都**缺席**而不是写个空值。
    expect(settled[0]).not.toHaveProperty('errorCode');
    expect(settled[0]).not.toHaveProperty('interruptedBy');
  });

  /**
   * **总和不是单次**：`usage.inputTokens` 是每一步的累加，工具循环每一步重发整段历史，
   * 二十步就是二十倍。上下文插件曾拿总和当"一次请求吃下了多少"去证伪窗口配置
   * （窗口配置的一致性检查），`peakInputTokens` 是给它的正确那个数。
   */
  it('多步运行记下单次请求的最大输入量，含缓存，且不等于各步之和', async () => {
    fixture = await makeLoopFixture([
      toolStep([{ callId: 'c1', name: 'Probe' }]),
      toolStep([{ callId: 'c2', name: 'Probe' }]),
      textStep('好'),
    ]);

    const result = await runAgentLoop({
      runId: 'run-settled-peak',
      log: fixture.log,
      model: fixture.model,
      modelName: 'test-model',
      tools: [fakeTool({ name: 'Probe' })],
      toolContext: fixture.toolContext,
      events: fixture.sink,
      input: userInput('干活'),
    });

    const settled = settledOf(await fixture.records());
    const perCall =
      result.usage.inputTokens / result.steps +
      result.usage.cacheReadTokens / result.steps +
      result.usage.cacheWriteTokens / result.steps;
    // 假传输层每步回同一份用量，于是单次最大 = 总和 / 步数。
    expect(result.steps).toBe(3);
    expect(settled[0]?.peakInputTokens).toBe(perCall);
    expect(settled[0]?.peakInputTokens).toBeLessThan(result.usage.inputTokens);
  });

  it('一次模型请求都没成功时不写 peakInputTokens', async () => {
    fixture = await makeLoopFixture([{ throws: { status: 401, message: '密钥无效' } }]);

    await runAgentLoop({
      runId: 'run-settled-no-peak',
      log: fixture.log,
      model: fixture.model,
      modelName: 'test-model',
      events: fixture.sink,
      input: userInput('你好'),
    });

    expect(settledOf(await fixture.records())[0]).not.toHaveProperty('peakInputTokens');
  });

  it('失败的运行也落，且带得走结构化错误码与那次真实烧掉的用量', async () => {
    // 「命令从未执行」那一类：模型请求已经成功发过一次（token 已经烧了），
    // 随后工具根本没能启动，整轮就此终止。失败那次的用量恰恰最要紧。
    fixture = await makeLoopFixture([toolStep([{ callId: 'c1', name: 'Bash' }])]);

    const result = await runAgentLoop({
      runId: 'run-settled-error',
      log: fixture.log,
      model: fixture.model,
      modelName: 'test-model',
      tools: [failingTool('Bash', 'sandbox-unavailable')],
      toolContext: fixture.toolContext,
      events: fixture.sink,
      input: userInput('跑条命令'),
    });

    expect(result.status).toBe('error');
    const settled = settledOf(await fixture.records());
    expect(settled).toHaveLength(1);
    expect(settled[0]?.status).toBe('error');
    // 码，不是文案：归因据它分流（`topos-observability` 第三刀）。
    expect(settled[0]?.errorCode).toBe('TOOL_EXECUTION_IMPOSSIBLE');
    // **不是空的**：这次运行真的发过一次模型请求，那笔账不能凭空消失。
    expect(settled[0]?.usage.turns).toBeGreaterThan(0);
    expect(settled[0]?.usage.inputTokens).toBeGreaterThan(0);
    expect(settled[0]?.usage).toEqual(result.usage);
  });

  it('错误码是**下层那个码**，不是一个"运行失败了"的统一常量', async () => {
    // 与上一条走的是完全不同的失败路径（端点拒收，一次模型请求都没成功）。
    // 两条一起才逼出"照抄下层的码"——只有一条时，写死任何一个常量都杀不掉。
    fixture = await makeLoopFixture([{ throws: { status: 401, message: '密钥无效' } }]);

    await runAgentLoop({
      runId: 'run-settled-unauthorized',
      log: fixture.log,
      model: fixture.model,
      modelName: 'test-model',
      events: fixture.sink,
      input: userInput('你好'),
    });

    const settled = settledOf(await fixture.records());
    expect(settled[0]?.status).toBe('error');
    expect(settled[0]?.errorCode).toBe('MODEL_UNAUTHORIZED');
  });

  /**
   * U01：重启后失败块要说得出「哪个来源、什么类别」，于是收场记录带完整错误，
   * 而且传输层贴上的出处一路不丢（重试引擎补尝试次数时也不许把它洗掉）。
   */
  it('失败收场落完整错误：类别、出处与尝试次数，与 run.finished 同一份', async () => {
    const origin = { sourceKey: 'src-a', sourceTitle: '来源甲', model: 'm-1' };
    fixture = await makeLoopFixture([
      { throws: new ModelError('MODEL_UNAUTHORIZED', '密钥无效', { category: 'auth', origin }) },
    ]);

    await runAgentLoop({
      runId: 'run-settled-origin',
      log: fixture.log,
      model: fixture.model,
      modelName: 'test-model',
      events: fixture.sink,
      input: userInput('你好'),
    });

    const settled = settledOf(await fixture.records())[0];
    expect(settled?.error?.category).toBe('auth');
    expect(settled?.error?.origin).toEqual(origin);
    expect(settled?.error?.attempts).toBe(1);
    expect(finishedOf(fixture)[0]?.error).toEqual(settled?.error);
  });

  it('被中止的运行落 interruptedBy，且与 run.finished 那条是同一个值', async () => {
    fixture = await makeLoopFixture([textStep('不该跑')]);
    const controller = new AbortController();
    controller.abort('会话被归档');

    await runAgentLoop({
      runId: 'run-settled-interrupted',
      log: fixture.log,
      model: fixture.model,
      modelName: 'test-model',
      signal: controller.signal,
      events: fixture.sink,
      input: userInput('你好'),
    });

    const settled = settledOf(await fixture.records());
    const finished = finishedOf(fixture);
    expect(settled).toHaveLength(1);
    expect(settled[0]?.status).toBe('interrupted');
    expect(finished).toHaveLength(1);
    // **同源**：两处各判一次必然漂移，而漂移了没有任何东西会报错。
    expect(settled[0]?.interruptedBy).toBe(finished[0]?.interruptedBy);
    expect(settled[0]?.interruptedBy).toBe('会话被归档');
  });

  it('不知道是谁掐的时候两边都不写这个字段——编一个出来会被当成事实', async () => {
    fixture = await makeLoopFixture([textStep('不该跑')]);
    const controller = new AbortController();
    // 不给理由：`abort()` 的默认 reason 是个 DOMException，那句话看着像解释，实际什么都没说。
    controller.abort();

    await runAgentLoop({
      runId: 'run-settled-anonymous',
      log: fixture.log,
      model: fixture.model,
      modelName: 'test-model',
      signal: controller.signal,
      events: fixture.sink,
      input: userInput('你好'),
    });

    const settled = settledOf(await fixture.records());
    expect(settled[0]?.status).toBe('interrupted');
    expect(settled[0]).not.toHaveProperty('interruptedBy');
    expect(finishedOf(fixture)[0]).not.toHaveProperty('interruptedBy');
  });

  it('模型看不到自己烧了多少：这条记录不进模型历史', async () => {
    fixture = await makeLoopFixture([textStep('好')]);

    await runAgentLoop({
      runId: 'run-settled-invisible',
      log: fixture.log,
      model: fixture.model,
      modelName: 'test-model',
      events: fixture.sink,
      input: userInput('你好'),
    });

    const records = await fixture.log.records();
    // 先确认它真的在日志里，否则下面那条"投影里没有"只是因为压根没落盘。
    expect(settledOf(records.map((record) => record.value))).toHaveLength(1);
    const { messages } = deriveMessages(fixture.log.sessionId, records);
    expect(messages.map((message) => message.origin.sourceType)).not.toContain('run.settled');
  });
});

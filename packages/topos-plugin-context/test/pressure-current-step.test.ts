/**
 * 临近提醒报的必须是**本步实际要发出去的那一份**，不是上一步那份。
 *
 * ## 实测出来的形态
 *
 * 用户粘进来一句 78,644 字的话，本轮估算 **9,244** token（只有系统提示词），
 * 下一轮才是 **127,222**。也就是说：真正把上下文撑爆的那一步，提醒**没有**赶上；
 * 它要等到下一步才说话，而那一步可能根本不存在（这一步就已经撞墙终止了）。
 *
 * ## 根因不是"顺序排错了"，是"这一个拦截点承担了两件事"
 *
 * `agent/pre-step` 派发在**输入落盘之前**，这个顺序是必需的——拦截器要能改写、
 * 拒绝本次输入，改写后的结果才是要落盘的那一份。而估算要的恰恰是落盘**之后**的
 * 那一份。两件事对同一个时刻提出了相反的要求，于是拆成两个拦截点：
 * 改写留在 `agent/pre-step`，估算搬到 `agent/request`（请求已装配、即将发出）。
 *
 * 本文件不关心它挂在哪个名字上——它跑一次**真实的运行**，只问一句：
 * 那句超长的话，是这一次运行就报得出来，还是要等下一次。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { estimateContextTokens } from '@/estimate';
import { CONTEXT_PRESSURE_CODE, attachContextPressure, pressureNotice } from '@/pressure';
import { runAgentLoop } from '@core/loop/run';
import type { AgentEvent } from '@core/protocol/events';
import { deriveMessages } from '@core/session/derive';

import { makeLoopFixture, textStep, userInput, type LoopFixture } from './support/loop';

function isPressure(event: AgentEvent): boolean {
  return event.type === 'notice' && event.code === CONTEXT_PRESSURE_CODE;
}

/**
 * 一句很长的话，**逐字复刻实测那次粘贴的量级**：78,644 个汉字。
 *
 * 按本包的折算（非 ASCII 每字 1.5 token）约为 11.8 万 token，越过 128K 窗口的
 * 八成档（104,857）——也就是说，这一句话本身就足以让提醒说话，前提是它被算进来。
 */
const HUGE_INPUT = '文'.repeat(78_644);

/** 窗口取组合根在"没填"时用的那个保守假定值（128K）。 */
const ASSUMED_WINDOW = 131_072;

let fixture: LoopFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

describe('本步认领的输入必须算进本步的估算', () => {
  it('一句超长的输入，在它进入模型请求的那一次运行里就报得出真实量级', async () => {
    fixture = await makeLoopFixture([textStep('好的')]);
    const log = fixture.log;
    const events: AgentEvent[] = [];
    attachContextPressure({
      bus: fixture.registry.events,
      emit: (event) => events.push(event),
      limitTokens: ASSUMED_WINDOW,
      // **与组合根装的那条默认逐字同义**：每次现读日志再投影，不缓存。
      history: async () => deriveMessages(log.sessionId, await log.records()).messages,
    });

    await runAgentLoop({
      runId: 'run-pressure-1',
      log,
      model: fixture.model,
      modelName: 'test-model',
      events: fixture.sink,
      bus: fixture.registry.events,
      input: userInput(HUGE_INPUT),
    });

    const pressure = events.filter(isPressure);
    expect(pressure).toHaveLength(1);

    /*
     * **报的那个数必须与真的发出去的那一份对得上**。判据取"这次请求真正带的消息"
     * 而不是一个手写的常数：常数会在估算系数调整时变成一条要跟着改的假约束，
     * 而"报的与发的是同一份"这条性质不该跟着任何系数走。
     */
    const sent = fixture.transport.requests[0]?.messages ?? [];
    expect(pressure[0]).toEqual(
      pressureNotice(estimateContextTokens(sent).estimatedTokens, ASSUMED_WINDOW),
    );
  });

  it('输入没超过阈值时照旧一声不吭——这不是"把提醒调灵敏"', async () => {
    fixture = await makeLoopFixture([textStep('好的')]);
    const log = fixture.log;
    const events: AgentEvent[] = [];
    attachContextPressure({
      bus: fixture.registry.events,
      emit: (event) => events.push(event),
      limitTokens: ASSUMED_WINDOW,
      history: async () => deriveMessages(log.sessionId, await log.records()).messages,
    });

    await runAgentLoop({
      runId: 'run-pressure-2',
      log,
      model: fixture.model,
      modelName: 'test-model',
      events: fixture.sink,
      bus: fixture.registry.events,
      input: userInput('你好'),
    });

    expect(events.filter(isPressure)).toEqual([]);
  });
});

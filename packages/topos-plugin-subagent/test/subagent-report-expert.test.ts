/**
 * **派出去的是哪个专家，必须跟着报告一起落盘。**
 *
 * 专家名此前只活在 `subagent.started` 这条 **agent 事件**里，跑完就散了；落进会话
 * 日志的 `subagent.report` 只剩一个 `subagentId`，而那是个随机标识。于是"哪个专家
 * 用得最多"这种再自然不过的问题，从日志里根本答不出来
 * （`topos-observability` D0 那张表里的第二个 ❌）。
 *
 * 判据有两条，缺一条都不够：
 *
 *  1. 日志里那条报告**带得上专家名**；
 *  2. 它与 `subagent.started` 那条 agent 事件里的**是同一个值**——两处各写一遍，
 *     迟早有一处漂移，而漂移了没有任何东西会报错。
 *
 * ## 后来多守的一半：线上那条报告帧也要带
 *
 * 协议次版本 23 给**线上的** `SubagentReportEvent`（`protocol/subagent.ts`，与上面那个
 * 会话事件同名但不是一个东西）也开了 `expert` 的格子。它是为回放开的——日志里没有
 * `subagent.started`，报告是唯一的载体——但**生产者在实时这条路上**：`suite.ts` 的
 * `onSettled` 不把 `SubagentReport.expert` 搬进那一帧，两条路的形状就分了叉，
 * 而"Wire 没做完"这种毛病不会有任何一处报错。
 */
import { afterEach, describe, expect, it } from 'vitest';

import type {
  SubagentReportEvent as SubagentReportFrame,
  SubagentStartedEvent,
} from '@core/protocol/subagent';
import type { SubagentReportEvent } from '@core/session/types';

import { makeAgentFixture, type AgentFixture } from './support/agent-fixture';
import { textStep, toolStep } from './support/loop';
import { wiring } from './support/wiring';

let fixture: AgentFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

const EXPERTS = {
  load: async (name: string) =>
    JSON.stringify({
      name,
      description: '一个只读的调研专家',
      mode: 'read-only',
      tools: ['Read'],
    }),
  list: async () => ['scout'],
};

function subagentConfig() {
  return { experts: EXPERTS, lifecycleId: 'life-1', newId: () => 'sub-1' };
}

async function runWithSubagent(expert: string): Promise<AgentFixture> {
  const one = await makeAgentFixture({
    attempts: [
      toolStep([
        { callId: 'c1', name: 'subagent_start', input: { expert, task: '查一下甲的资料' } },
      ]),
      textStep('已经派出去了。'),
    ],
  });
  await one
    .agent(wiring({ subagent: subagentConfig() as never }))
    .start({ input: [{ type: 'user.message', text: '找人查一下甲' }] });
  return one;
}

describe('子代理报告里的专家名', () => {
  it('日志里那条报告带得上专家名', async () => {
    fixture = await runWithSubagent('scout');

    const reports = (await fixture.records()).filter(
      (event): event is SubagentReportEvent => event.type === 'subagent.report',
    );

    expect(reports).toHaveLength(1);
    expect(reports[0]?.expert).toBe('scout');
  });

  it('与 subagent.started 那条 agent 事件同源，不是第二处记录', async () => {
    fixture = await runWithSubagent('scout');

    const started = fixture.events.filter(
      (event): event is SubagentStartedEvent => event.type === 'subagent.started',
    );
    const reports = (await fixture.records()).filter(
      (event): event is SubagentReportEvent => event.type === 'subagent.report',
    );

    expect(started).toHaveLength(1);
    expect(reports[0]?.expert).toBe(started[0]?.expert);
  });

  /**
   * **实时那条帧流上的报告帧也带着它**（协议次版本 23）。
   *
   * 这一条守的是 Wire：格子开在 core 的协议里、投影那一侧照搬了，而**产线上真正
   * 发出这一帧的地方是 `suite.ts` 的 `onSettled`**。它不搬，两条路（实时 / 回放）
   * 发出来的同一种事件形状就分了叉，而没有任何一处会报错——界面上的表现是"昨天那张
   * 卡有名字，刚跑完这张反而没有"。
   *
   * 断的是**帧上那个值等于起手帧上的那个**，不是等于一个写死的字符串：写死的话，
   * 一个 `expert: 'scout'` 的硬编码实现照样绿。
   */
  it('线上那条报告帧也带着专家名，且与起手帧同源', async () => {
    fixture = await runWithSubagent('scout');

    const started = fixture.events.filter(
      (event): event is SubagentStartedEvent => event.type === 'subagent.started',
    );
    const frames = fixture.events.filter(
      (event): event is SubagentReportFrame => event.type === 'subagent.report',
    );

    expect(frames).toHaveLength(1);
    expect(frames[0]?.expert).toBe(started[0]?.expert);
  });
});

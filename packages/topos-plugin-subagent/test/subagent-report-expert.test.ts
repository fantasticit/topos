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
 */
import { afterEach, describe, expect, it } from 'vitest';

import type { SubagentStartedEvent } from '@core/protocol/subagent';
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
    expect(started[0]?.sourceCallId).toBe('c1');
    expect(reports[0]?.expert).toBe(started[0]?.expert);
  });
});

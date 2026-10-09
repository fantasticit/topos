/**
 * **派出去的是哪个专家，必须跟着报告一起落盘，并与线上那张卡同源。**
 *
 * 判据有三条，缺一条都不够：
 *
 *  1. 日志里那条报告**带得上专家名**（资料页「各派了谁」从它计，派出去的是谁从此答得出）；
 *  2. 它与线上开始那张卡的身份章种子**是同一个值**——两处各写一遍，迟早有一处漂移；
 *  3. 卡片上的称呼取专家配置的职业名（内置专家的中文名就是它），没有就是专家标识——
 *     报告事件封存的历史卡与实时卡说同一个名字。
 *
 * 另守一条 Wire：开始那张卡**吸收派出它的那次工具调用**（执行前拦截点记下调用标识，执行体按
 * 入参取回）——这条链断了的现象是转录里同一件事画两遍。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { SUBAGENT_REPORT_EVENT } from '@/events';

import { makeAgentFixture, type AgentFixture } from './support/agent-fixture';
import { textStep, toolStep } from './support/loop';
import { wiring } from './support/wiring';
import { cardsOf, reportsIn } from './support/cards';

let fixture: AgentFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

function expertsWith(profession?: string) {
  return {
    load: async (name: string) =>
      JSON.stringify({
        name,
        description: '一个只读的调研专家',
        mode: 'read-only',
        tools: ['Read'],
        ...(profession === undefined ? {} : { profession }),
      }),
    list: async () => ['scout'],
  };
}

function subagentConfig(profession?: string) {
  return { experts: expertsWith(profession), lifecycleId: 'life-1', newId: () => 'sub-1' };
}

async function runWithSubagent(expert: string, profession?: string): Promise<AgentFixture> {
  const one = await makeAgentFixture({
    attempts: [
      toolStep([
        { callId: 'c1', name: 'subagent_start', input: { expert, task: '查一下甲的资料' } },
      ]),
      textStep('已经派出去了。'),
    ],
  });
  await one
    .agent(wiring({ subagent: subagentConfig(profession) as never }))
    .start({ input: [{ type: 'user.message', text: '找人查一下甲' }] });
  return one;
}

describe('子代理报告里的专家名', () => {
  it('日志里那条报告带得上专家名', async () => {
    fixture = await runWithSubagent('scout');

    const reports = reportsIn(await fixture.records());

    expect(reports).toHaveLength(1);
    expect(reports[0]?.expert).toBe('scout');
  });

  it('与线上开始那张卡同源，不是第二处记录', async () => {
    fixture = await runWithSubagent('scout');

    const started = cardsOf(fixture.events)[0];
    const reports = reportsIn(await fixture.records());

    expect(started?.avatar?.seed).toBe('scout');
    expect(reports[0]?.expert).toBe(started?.avatar?.seed);
  });

  it('卡片称呼取职业名；历史卡与实时卡说同一个名字', async () => {
    fixture = await runWithSubagent('scout', '侦察员');

    const live = cardsOf(fixture.events);
    const sealed = (await fixture.records()).flatMap((event) =>
      event.type === 'extension' &&
      event.extType === SUBAGENT_REPORT_EVENT &&
      event.uiPresentation?.kind === 'descriptor'
        ? [event.uiPresentation.descriptor]
        : [],
    );

    expect(live.map((card) => card.title)).toEqual(['侦察员', '侦察员']);
    expect(sealed.map((card) => card.title)).toEqual(['侦察员']);
  });

  it('没有职业名时称呼就是专家标识', async () => {
    fixture = await runWithSubagent('scout');

    expect(cardsOf(fixture.events)[0]?.title).toBe('scout');
  });

  it('开始那张卡吸收派出它的那次工具调用', async () => {
    fixture = await runWithSubagent('scout');

    expect(cardsOf(fixture.events).map((card) => card.absorbsToolCallId)).toEqual(['c1', 'c1']);
  });
});

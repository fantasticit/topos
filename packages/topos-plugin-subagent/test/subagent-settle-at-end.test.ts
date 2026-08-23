/**
 * **一次运行不许把在飞的子代理默默丢掉。**
 *
 * 此前那条路实测过，三件事同时成立：
 *
 *  1. 父运行走正常收尾（宿主的 `run.dispose()`）时，子会话继承的中止信号被拉响，
 *     在飞的子代理当场变成 `interrupted`、`summary` 为空——**活干了一半被掐死**。
 *  2. 报告投递的排空钩子注册在步首、在运行的 `finally` 里被摘掉；收件箱与账本又都是
 *     **按运行**造的。于是那份报告落进一个再也不会被排空的收件箱，模型永远看不到。
 *  3. 而 `subagent_start` 的返回值明写着「它的报告完成后会自己出现在你的上下文里」。
 *     在不等的那条路上，这句话是假的。
 *
 * 修法：收尾前**等在飞的子代理回来**，再把收件箱最后排空一次。报告进的是会话日志，
 * 因此下一轮就看得见——这一轮的答复来不及用上它，但那份工作不再白做。
 *
 * 判据落在**会话日志里有没有那条报告、以及它的收场是不是正常完成**，
 * 不落在"调没调 waitFor"。
 */
import { afterEach, describe, expect, it } from 'vitest';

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

describe('运行收尾前把在飞的子代理等回来', () => {
  it('模型派完就收尾时，报告仍然落进会话日志，且是正常完成', async () => {
    fixture = await makeAgentFixture({
      attempts: [
        toolStep([
          {
            callId: 'c1',
            name: 'subagent_start',
            input: { expert: 'scout', task: '查一下甲的资料' },
          },
        ]),
        // 父代理拿到"已起子代理"之后直接收尾——这正是要防的那条路。
        // 之后的请求（子代理那一次）复用最后一条脚本，于是它也能正常说完话。
        textStep('已经派出去了。'),
      ],
    });

    const agent = fixture.agent(wiring({ subagent: subagentConfig() as never }));
    await agent.start({ input: [{ type: 'user.message', text: '找人查一下甲' }] });

    const records = await fixture.records();
    const reports = records.filter((event) => event.type === 'subagent.report');

    expect(reports).toHaveLength(1);
    expect((reports[0] as { status?: string }).status).toBe('completed');
  });

  it('没有子代理在飞时不多等、也不往日志里写东西', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('直接说完')] });

    const agent = fixture.agent(wiring({ subagent: subagentConfig() as never }));
    await agent.start({ input: [{ type: 'user.message', text: '随便说点什么' }] });

    const records = await fixture.records();

    expect(records.filter((event) => event.type === 'subagent.report')).toEqual([]);
  });
});

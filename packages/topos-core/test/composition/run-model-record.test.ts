/**
 * **这次运行用的是哪个模型，必须能从会话日志重建。**
 *
 * 模型名一直是进请求的（`step.ts` 里 `model: state.options.modelName`），却从来没有
 * 落进会话日志——重放一次运行时，"当时用的是哪个模型"答不出来。而现在用户可以配
 * 一排模型并在新建对话时挑一个，这个空洞会立刻变成真问题：同一段历史，用 A 跑出来的
 * 和用 B 跑出来的看不出区别，而账单与质量差异全在这上面。
 *
 * ## 为什么是记账事件而不是模型可见事件
 *
 * 它不进模型历史——模型不需要知道自己叫什么。记账事件正是为这类"要能重建、但不该
 * 灌给模型"的事实准备的。
 *
 * ## 为什么不复用 session.started
 *
 * 那条事件**根本没有任何地方在写**（全仓只出现在类型、投影表与脱敏表里）。
 * 往一个死事件上挂字段，等于把这条记录也一起变成死的。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { textStep } from '../loop/support';
import { makeAgentFixture, type AgentFixture } from '../integration/support/agent-fixture';

let fixture: AgentFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

async function eventsOf(one: AgentFixture): Promise<readonly { type: string }[]> {
  const records = await one.session.log.records();
  return records.map((record) => record.value as { type: string });
}

describe('会话日志里的模型记录', () => {
  it('首个模型请求前记录最终工具表，定义与实际请求逐项一致', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });
    const agent = fixture.agent({ modelName: '工具审计模型', bashTool: false });

    await agent.start({ input: [{ type: 'user.message', text: '列出能力' }] });

    const events = await eventsOf(fixture);
    const recorded = events.find((one) => one.type === 'run.tools') as
      { runId?: string; tools?: readonly unknown[] } | undefined;
    expect(recorded?.runId).toBe(fixture.run.runId);
    expect(recorded?.tools).toEqual(
      fixture.transport.requests[0]?.tools?.map(({ name, description, schema }) => ({
        name,
        description,
        inputSchema: schema,
      })),
    );
  });

  it('跑完一次运行，日志里有这次用的模型名', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });
    const agent = fixture.agent({ modelName: '甲模型', bashTool: false });

    await agent.start({ input: [{ type: 'user.message', text: '干点活' }] });
    const events = await eventsOf(fixture);

    const recorded = events.find((one) => one.type === 'run.model') as
      { model?: string; runId?: string } | undefined;
    expect(recorded?.model).toBe('甲模型');
    // 带上运行标识：一个会话跑很多次，不带就分不清哪条对应哪次。
    expect(recorded?.runId).toBe(fixture.run.runId);
  });

  it('与真正发给模型的那个名字一致——记一个和请求不同的名字比不记更糟', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });
    const agent = fixture.agent({ modelName: '乙模型', bashTool: false });

    await agent.start({ input: [{ type: 'user.message', text: '干点活' }] });

    const requested = fixture.transport.requests[0]?.model;
    const events = await eventsOf(fixture);
    const recorded = events.find((one) => one.type === 'run.model') as { model?: string };
    expect(recorded.model).toBe(requested);
  });

  it('**不进模型历史**——模型不需要知道自己叫什么', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });
    const agent = fixture.agent({ modelName: '丙模型', bashTool: false });

    await agent.start({ input: [{ type: 'user.message', text: '干点活' }] });

    const sent = JSON.stringify(fixture.transport.requests[0]?.messages ?? []);
    expect(sent).not.toContain('丙模型');
  });
});

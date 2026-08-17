/**
 * **工作项动了，界面要看得见。**
 *
 * 协议为工作树留了两条事件（`work.delta` / `work.focus`，次版本 8），界面那边
 * `TaskListCard` 也早就写好了在等它们。而 `diffWorkItemViews`——`work.delta` 的
 * **唯一**生产者——**全仓零调用者**；`WorkItemView` 除了协议模块自己，没有任何
 * 生产方或消费方。
 *
 * 实测（宿主帧埋点）：`work_create` 返回 `status: "ok"`，而一帧 `work.delta`
 * 都没发。用户看到的是「任务列表」这张卡点开永远是空的——不是渲染错，是那条
 * 事件从来没人发过。这正是 CLAUDE.md 点名的那种欠账（「有实现、有用例、有导出，
 * 全仓零调用者」）。
 *
 * 判据落在**事件出口**上：那是界面唯一的来源。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { createAgent } from '@/composition/agent';
import type { AgentEvent } from '@/protocol/events';
import type { WorkDeltaEvent } from '@/protocol/work';
import type { ModelStreamChunk, ModelTransport, TransportRequest } from '@/model/types';

import { makeAgentFixture, type AgentFixture } from '../integration/support/agent-fixture';

let fixture: AgentFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

/** 建一条工作项，再把它推进到进行中，然后收工。 */
function scripted(): ModelTransport {
  let calls = 0;
  return {
    id: 'scripted',
    async *stream(_request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      const index = calls;
      calls += 1;
      yield { type: 'message_start', messageId: `m${String(index)}` };
      if (index === 0) {
        yield { type: 'tool_call_start', callId: 'c1', name: 'work_create' };
        yield {
          type: 'tool_call_input_delta',
          callId: 'c1',
          partialJson: JSON.stringify({ id: 'w1', title: '查清配套', scope: 'session' }),
        };
        yield { type: 'tool_call_end', callId: 'c1' };
        yield { type: 'stop', reason: 'tool_use' };
      } else if (index === 1) {
        yield { type: 'tool_call_start', callId: 'c2', name: 'work_update' };
        yield {
          type: 'tool_call_input_delta',
          callId: 'c2',
          partialJson: JSON.stringify({ id: 'w1', status: 'in_progress' }),
        };
        yield { type: 'tool_call_end', callId: 'c2' };
        yield { type: 'stop', reason: 'tool_use' };
      } else {
        yield { type: 'text_delta', text: '做完了' };
        yield { type: 'stop', reason: 'end_turn' };
      }
      yield { type: 'usage', usage: USAGE };
    },
  };
}

async function runWithWork(): Promise<readonly AgentEvent[]> {
  fixture = await makeAgentFixture({ attempts: [] });
  const seen: AgentEvent[] = [];
  const agent = createAgent(fixture.run, {
    modelName: 'test-model',
    deploymentMode: 'workspace-write',
    requiredEnforcement: 'full',
    transport: scripted(),
    systemPrompt: false,
    work: {},
    events: (event: AgentEvent) => {
      seen.push(event);
    },
  } as never);
  await agent.start({ input: [{ type: 'user.message', text: '干活' }] });
  return seen;
}

function deltas(seen: readonly AgentEvent[]): readonly WorkDeltaEvent[] {
  return seen.filter((event) => event.type === 'work.delta') as unknown as WorkDeltaEvent[];
}

describe('工作项的增量真的发得出去', () => {
  it('建了一条就发一帧增量——界面唯一的来源', async () => {
    const seen = await runWithWork();

    const added = deltas(seen).flatMap((event) => event.added ?? []);
    expect(added.map((item) => item.title)).toContain('查清配套');
  });

  it('推进状态发的是 changed，不是又 added 一遍', async () => {
    const seen = await runWithWork();

    const changed = deltas(seen).flatMap((event) => event.changed ?? []);
    expect(changed.map((item) => item.status)).toContain('in_progress');
    // 同一条项被"新增"两次的话，界面上会出现两行同样的任务。
    expect(deltas(seen).flatMap((event) => event.added ?? []).length).toBe(1);
  });

  it('线上形状是 WorkItemView，不是运行时那份', async () => {
    const seen = await runWithWork();

    const item = deltas(seen).flatMap((event) => event.added ?? [])[0];
    // `assignee` 在协议里是**不透明分类字符串**，运行时那份是个带 kind 的对象。
    expect(item?.assignee).toBe('self');
    expect(item?.scope).toBe('session');
    // 运行时独有的字段不许漏上线：`origin` / `sessions` 是运行时与资料库的账。
    expect(Object.keys(item ?? {})).not.toContain('origin');
  });

  it('没有变化就不发空帧——每帧几个字节要乘以帧数', async () => {
    const seen = await runWithWork();

    /*
     * 两处刻意不这么写：
     *
     *  - 谓词**不能照抄实现里的发送门卫**（`added+changed+removed > 0`），那是让
     *    实现去否定自己的判断，永远不可能红；
     *  - `Array.every` 对空数组恒真，所以先钉住"真的发过帧"——否则一个一帧都不发
     *    的实现也能过这条。
     */
    const sent = deltas(seen);
    expect(sent.length).toBeGreaterThan(0);
    const empty = sent.filter(
      (event: WorkDeltaEvent) =>
        (event.added ?? []).length === 0 &&
        (event.changed ?? []).length === 0 &&
        (event.removed ?? []).length === 0,
    );
    expect(empty).toEqual([]);
  });

  it('不装工作项的运行一帧都不发', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const seen: AgentEvent[] = [];
    const agent = createAgent(fixture.run, {
      modelName: 'test-model',
      deploymentMode: 'workspace-write',
      requiredEnforcement: 'full',
      transport: scripted(),
      systemPrompt: false,
      events: (event: AgentEvent) => {
        seen.push(event);
      },
    } as never);
    await agent.start({ input: [{ type: 'user.message', text: '干活' }] });

    expect(deltas(seen)).toEqual([]);
  });
});

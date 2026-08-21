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

import { createAgent } from '@core/composition/agent';
import type { AgentEvent } from '@core/protocol/events';

import { WORK_CONFIG_KEY, workItemViewOf, workToolExtension } from '@/index';
import type { WorkDeltaEvent } from '@core/protocol/work';
import type { ModelStreamChunk, ModelTransport, TransportRequest } from '@core/model/types';

import { makeAgentFixture, type AgentFixture } from './support/agent-fixture';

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
    // 配置口袋 + 工具贡献：两样都要，缺一样模型就建不出项（工具表里没有 `work_*`）。
    extensions: { [WORK_CONFIG_KEY]: {} },
    toolExtensions: [workToolExtension()],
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

/**
 * **线上那个「谁在干」取的是派发键，不是 `kind`**（D5 的另一半）。
 *
 * 这条是变异检验逼出来的：把 `dispatchKeyOf(item.assignee)` 换回 `item.assignee.kind`，
 * 全仓（工作项 336 条、团队 215 条、宿主 468 条）**一条都不红**——因为此前没有任何
 * 用例问过信封那一支拍平成什么。
 *
 * 而它一旦退化，后果是界面上**一条派给成员的项与一条派给子代理的项长得一模一样**
 * （都叫 `extension`），而「谁在干」正是这个字段存在的全部理由。
 *
 * 判据用一个**本包自己造的** `extKind`：这一层不该认识 `topos.team.member` 这种别的包
 * 的常量，它只需要证明"信封里的那个键被拍到了线上"。真实取值那一半由
 * `@topos/plugin-team` 的用例端到端守着。
 */
describe('线上的执行者取的是派发键', () => {
  it('信封那一支拍平成 extKind，而不是所有插件共用的 `extension`', () => {
    const view = workItemViewOf({
      id: 'w1',
      title: '某件事',
      status: 'in_progress',
      scope: 'session',
      assignee: { kind: 'extension', extKind: 'topos-test.runner', params: { who: '张三' } },
      origin: { kind: 'model' },
    });

    expect(view.assignee).toBe('topos-test.runner');
    // 防"两个都退化成同一个值"：内置那几支仍然原样是自己的 `kind`。
    expect(
      workItemViewOf({
        id: 'w2',
        title: '跑命令',
        status: 'pending',
        scope: 'session',
        assignee: { kind: 'job', command: 'true' },
        origin: { kind: 'model' },
      }).assignee,
    ).toBe('job');
  });

  /**
   * **`params` 一个字段都不上线**：那是运行时的账（"用什么参数干"），
   * 而线上只回答"谁在干"。发上去只会让每帧变大、让线上契约多背几个字段。
   */
  it('执行者的参数不跟着上线', () => {
    const view = workItemViewOf({
      id: 'w1',
      title: '某件事',
      status: 'in_progress',
      scope: 'session',
      assignee: { kind: 'extension', extKind: 'topos-test.runner', params: { who: '张三' } },
      origin: { kind: 'model' },
    });

    expect(JSON.stringify(view)).not.toContain('张三');
  });
});

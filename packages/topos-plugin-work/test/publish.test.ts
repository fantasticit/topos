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

import { WORK_CONFIG_KEY, workItemViewOf, workStoreFor, workToolExtension } from '@/index';
import type { WorkAssignee } from '@/index';
import { applyWorkDelta } from '@core/protocol/work-sync';
import type { WorkDeltaEvent, WorkItemView } from '@core/protocol/work';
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

async function runAgent(transport: ModelTransport): Promise<readonly AgentEvent[]> {
  fixture = await makeAgentFixture({ attempts: [] });
  const seen: AgentEvent[] = [];
  const agent = createAgent(fixture.run, {
    modelName: 'test-model',
    deploymentMode: 'workspace-write',
    requiredEnforcement: 'full',
    transport,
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

async function runWithWork(): Promise<readonly AgentEvent[]> {
  return runAgent(scripted());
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
 * **依赖声明一路带到线上那一帧。**
 *
 * 这条是一次真实翻车逼出来的：`workItemViewOf` 是全仓**唯一**的 `WorkItemView` 生产者，
 * 而它没有拷 `dependsOn`。`satisfies WorkItemView` 拦不住——少一个可选字段照样满足。
 * 连锁反应是 `work-sync.ts` 的 `sameDependsOn` 成死代码、界面那格恒空，**「多前置汇合」
 * 在产线上根本画不出来**，而这正是这份改动的招牌功能。
 *
 * 翻车的根因不是少写一行，是**每一层各自都有用例、没有一条串起来**：工具层证明
 * `dependsOn` 收得下，运行时层证明就绪判据认得它，协议层证明 diff 比得出它，界面层证明
 * 拿到它能画——四条全绿，中间那一步把它丢了。
 *
 * 因此这条用例**只认两端**：一端是模型真的调了 `work_create` 建出一条带前置的项，
 * 另一端是一个**只有事件流的消费者**把收到的帧并起来之后手里那份树。中间的任何一层
 * 都不断言——断言中间层正是上面那四条已经做过的事。
 *
 * 折叠用 `applyWorkDelta`（协议自带的接收侧）而不是自己写一遍 upsert：消费者手里那份
 * 状态是怎么长出来的属于线上契约，测试另写一份等于让判据与线上分家。
 */
describe('依赖声明一路带到线上那一帧', () => {
  /** 建两条前置，再建一条同时等着这两条的项。 */
  function scriptedWithDepends(): ModelTransport {
    const steps: readonly (readonly [string, Record<string, unknown>])[] = [
      ['c1', { id: 't1', title: '收集资料', scope: 'session' }],
      ['c2', { id: 't2', title: '整理提纲', scope: 'session' }],
      ['c3', { dependsOn: ['t1', 't2'], id: 't3', scope: 'session', title: '写报告' }],
    ];
    let calls = 0;
    return {
      id: 'scripted-depends',
      async *stream(_request: TransportRequest): AsyncIterable<ModelStreamChunk> {
        const step = steps[calls];
        calls += 1;
        yield { type: 'message_start', messageId: `md${String(calls)}` };
        if (step === undefined) {
          yield { type: 'text_delta', text: '建好了' };
          yield { type: 'stop', reason: 'end_turn' };
        } else {
          const [callId, input] = step;
          yield { type: 'tool_call_start', callId, name: 'work_create' };
          yield { type: 'tool_call_input_delta', callId, partialJson: JSON.stringify(input) };
          yield { type: 'tool_call_end', callId };
          yield { type: 'stop', reason: 'tool_use' };
        }
        yield { type: 'usage', usage: USAGE };
      },
    };
  }

  /** 一个只有事件流的消费者：把收到的每一帧并进手里那份树，失步当场炸。 */
  function consumedTree(seen: readonly AgentEvent[]): readonly WorkItemView[] {
    let items: readonly WorkItemView[] = [];
    for (const frame of deltas(seen)) {
      const applied = applyWorkDelta(items, frame);
      // 失步说明这份判据本身站不住，接着断言 `dependsOn` 只会得到一个说不清的红。
      expect(applied).toMatchObject({ ok: true });
      items = applied.ok ? applied.items : items;
    }
    return items;
  }

  it('模型建了一条带两个前置的项，消费者手里那份树上带得出这两个前置', async () => {
    const seen = await runAgent(scriptedWithDepends());

    const tree = consumedTree(seen);
    // 先钉住"这一趟真的建出了三条"：少了这句，一个一帧都不发的实现也能让下面那句空过。
    expect(tree.map((item) => item.id)).toEqual(['t1', 't2', 't3']);
    const target = tree.find((item) => item.id === 't3');
    /*
     * **逐元素比、且比顺序**：声明顺序就是"此刻卡在谁"的取值顺序（协议次版本 17），
     * 只断言"有这个字段"或"条数是 2"都放得过一个把顺序打乱的投影。
     */
    expect(target?.dependsOn).toEqual(['t1', 't2']);
  });

  /**
   * **「多前置汇合」这件事在线上分得出来**——那是这个字段存在的全部理由。
   *
   * 判据落在**界面真正读的那两个数**上（`active-dock.ts` 的 `count` 与 `pending`），
   * 而不是再断言一遍字段本身：上面那条已经管字段，这条管的是"拿到它之后，一条链上的
   * 下一环与一个多路汇合点分不分得开"。
   */
  it('线上分得出「单前置连线」与「多前置汇合」', async () => {
    const seen = await runAgent(scriptedWithDepends());

    const tree = consumedTree(seen);
    const countOf = (id: string): number =>
      (tree.find((item) => item.id === id)?.dependsOn ?? []).length;
    expect([countOf('t1'), countOf('t3')]).toEqual([0, 2]);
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

/**
 * **执行者的实例身份上线，参数照旧不上线**（`topos-team-orchestration` D1/D2，
 * 协议次版本 23）。
 *
 * 两栏各说一件事：`assignee` 是"哪一类执行者"（同一个团里所有成员项共用一个派发键），
 * `assigneeRef` 是"其中的哪一位"。少了后者，线上每一条成员项长得完全一样。
 *
 * 判据落在**投影的产物**上，而不是断言实现里有那一行：前者一旦退化，下面那条
 * 端到端的也会跟着红——那才是这一格真正要守的东西。
 */
describe('执行者的实例身份跟着上线', () => {
  const withRef = (ref: string | undefined): WorkItemView =>
    workItemViewOf({
      id: 'w1',
      title: '某件事',
      status: 'in_progress',
      scope: 'session',
      assignee: {
        kind: 'extension',
        extKind: 'topos-test.runner',
        params: { who: '张三' },
        ...(ref === undefined ? {} : { ref }),
      },
      origin: { kind: 'model' },
    });

  it('信封带着身份就投影出来，且与派发键是两栏', () => {
    const view = withRef('张三');

    expect([view.assignee, view.assigneeRef]).toEqual(['topos-test.runner', '张三']);
  });

  it('没有身份的那几支一个字都不写——空缺与空串混着发只会换来一帧假增量', () => {
    // 三种"没有身份"：信封没给、信封给了空串、以及压根不是信封的那几支。
    expect(Object.hasOwn(withRef(undefined), 'assigneeRef')).toBe(false);
    expect(Object.hasOwn(withRef(''), 'assigneeRef')).toBe(false);
    expect(
      Object.hasOwn(
        workItemViewOf({
          id: 'w2',
          title: '跑命令',
          status: 'pending',
          scope: 'session',
          assignee: { kind: 'job', command: 'true' },
          origin: { kind: 'model' },
        }),
        'assigneeRef',
      ),
    ).toBe(false);
  });
});

/**
 * **一次改派产出一帧带着新身份的增量**——这条守的是 D2 点名的那个形态：
 * 「每一层各自都有用例，而整条链是断的」。
 *
 * `dependsOn` 在这里翻过一次一模一样的车：投影漏了一行，`satisfies` 拦不住
 * （可选字段少一个照样满足），比对函数成死代码，面板那格恒空，**而每一层各自都有用例**。
 *
 * 改派这条路上还多一层危险：改派前后 `assignee` 那一栏**完全相同**（两位成员共用
 * 同一个派发键），因此漏了比对的后果不是"少一个字段"，是**整帧不发**——界面上那一项
 * 永远挂在前一个人名下，且现场看不出任何异常。
 *
 * **判据只认两端**：一端是往生产那条写入通路（`workStoreFor` 装出来的那一摞，
 * `WorkStore.apply` 是所有写入的唯一出口）提交一次改派，另一端是一个**只有事件流的
 * 消费者**把收到的帧用协议自带的接收侧折起来之后手里那份树。中间一层都不断言。
 *
 * **为什么不经 `work_update` 工具**：`WorkOperation.update` 有 `assignee` 这一格，
 * 而 `UPDATE_SCHEMA` 里没有对应入参——模型今天改不了派给谁（tasks.md 那句
 * 「一次 `work_update` 改派」在今天的工具面上不成立，如实记在报告里）。
 * 改派的真实生产者只可能是运行时自己，而它走的正是这条 `apply`。
 */
describe('一次改派一路带到线上那一帧', () => {
  const runnerAssignee = (who: string): WorkAssignee => ({
    kind: 'extension',
    extKind: 'topos-test.runner',
    params: { who },
    ref: who,
  });

  /** 一个只有事件流的消费者：把收到的每一帧并进手里那份树，失步当场炸。 */
  function consumed(seen: readonly AgentEvent[]): readonly WorkItemView[] {
    let items: readonly WorkItemView[] = [];
    for (const frame of deltas(seen)) {
      const applied = applyWorkDelta(items, frame);
      expect(applied).toMatchObject({ ok: true });
      items = applied.ok ? applied.items : items;
    }
    return items;
  }

  it('改派之后，只看事件流的消费者手里那一项换了人', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const seen: AgentEvent[] = [];
    const store = workStoreFor(fixture.run, {
      extensions: { [WORK_CONFIG_KEY]: {} },
      events: (event: AgentEvent) => {
        seen.push(event);
      },
    });
    expect(store).toBeDefined();

    const created = await store?.apply([
      {
        kind: 'create',
        item: {
          id: 'w1',
          title: '查清配套',
          status: 'pending',
          scope: 'session',
          assignee: runnerAssignee('张三'),
          origin: { kind: 'model' },
        },
      },
    ]);
    expect(created).toMatchObject({ ok: true });
    // 先钉住"改派之前线上认的是第一位"：少了这句，一个恒不写身份的实现也能让下面空过。
    expect(consumed(seen).map((one) => one.assigneeRef)).toEqual(['张三']);

    const framesBefore = deltas(seen).length;
    const reassigned = await store?.apply([
      { kind: 'update', id: 'w1', assignee: runnerAssignee('李四') },
    ]);
    expect(reassigned).toMatchObject({ ok: true });

    // 一帧都没多发 = 比对函数漏了这一栏；这句把"整帧不发"那种失败与"投影漏了"分开。
    expect(deltas(seen).length).toBeGreaterThan(framesBefore);
    expect(consumed(seen).map((one) => one.assigneeRef)).toEqual(['李四']);
  });
});

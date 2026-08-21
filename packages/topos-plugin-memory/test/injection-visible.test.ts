/**
 * **模型看得见的那几条记忆，用户也得看得见**（`topos-plugin-surface` D1 的 L0）。
 *
 * 在这之前，每步注入是这样一件事：拦截器在请求前把检索到的记忆写进会话日志，
 * `registerModelVisibleEvent` 把它投影成一条 `role: 'user'` 的消息塞进模型历史——
 * **模型于是读到了几条陈年事实，而屏幕上一个字都没有**。用户看到的是 agent 忽然
 * 提起一件本轮没人说过的事，而唯一查得到它的地方是诊断面里的回放。
 *
 * 这不是"少显示了点什么"，是**上下文里多了内容而用户不知道**。同一件事的另一半
 * （模型可见即已记录）早就有闸守着；这一半一直没有。
 *
 * 三条纪律，每一条都能真出事故：
 *
 *  1. **真的注了才发。** 一条都没检索到、或检索到的每条都已经在上下文里可见时，
 *     屏幕上不该多出一张"注入了 0 条"的卡。
 *  2. **卡上说得出条数、来路与正文。** 三样都在 `MemoryInjectionResult` 里现成算好了，
 *     此前被一个裸 `await` 当场丢弃。
 *  3. **没有事件出口时照常注入。** 出口是组合根给的（命令行今天不给），
 *     不给的结果必须是「没人看」而不是「记忆不注入了」。
 */
import { afterEach, describe, expect, it } from 'vitest';

import {
  beginRun,
  createProcessContext,
  openSessionContext,
  openWorkspaceContext,
} from '@core/composition/index';
import { AGENT_PRE_STEP } from '@core/loop/events';
import type { AgentEvent } from '@core/protocol/events';
import type { SessionEvent } from '@core/session/types';
import { PRESENTATION_FIELD } from '@topos/core/extension';

import { MEMORY_INJECTED_DISPLAY_TYPE, memoryInjectionDisplayEvent } from '@/display';
import { attachMemoryInjection, createMemoryStoreFor } from '@/runtime';

import { dropHome, makeHome } from './support/composition';

const homes: string[] = [];

afterEach(async () => {
  await Promise.all(homes.splice(0).map((home) => dropHome(home)));
});

const QUESTION = '公司的报销流程是什么';

interface Fixture {
  readonly events: readonly AgentEvent[];
  step(): Promise<void>;
  /** 会话日志里落下的事件。用来分开「没发卡」与「压根没注入」。 */
  logged(): Promise<readonly SessionEvent[]>;
  /** 中途再记一条。**混合步**要它：库里既有已经注过的，也有刚长出来的。 */
  remember(scope: 'user' | 'workspace', text: string): Promise<unknown>;
}

interface FixtureOptions {
  /** 组合根给不给事件出口。缺省给。 */
  readonly wired?: boolean;
  /** 库里先放什么。缺省放两条与问题相关的。 */
  readonly seed?: readonly { readonly scope: 'user' | 'workspace'; readonly text: string }[];
}

const SEED = [
  { scope: 'workspace' as const, text: '报销走飞书审批，单据当月内提交' },
  { scope: 'user' as const, text: '报销时我一般用公司卡付款，不走个人垫付' },
];

/** 真进程上下文、真会话日志、真存储、真拦截器。一个替身都没有。 */
async function fixture(options: FixtureOptions = {}): Promise<Fixture> {
  const home = await makeHome('inject-visible');
  homes.push(home);
  const runtime = createProcessContext({ home });
  const workspace = await openWorkspaceContext(runtime, { userId: 'u1', workspaceId: 'w1' });
  const session = openSessionContext(workspace, { sessionId: 's1' });
  const run = beginRun(session, { runId: 'r1' });
  const store = createMemoryStoreFor(run);
  for (const one of options.seed ?? SEED) {
    await store.write(one);
  }
  const events: AgentEvent[] = [];
  attachMemoryInjection({
    run,
    store,
    ...(options.wired === false ? {} : { emit: (event: AgentEvent) => events.push(event) }),
  });
  return {
    events,
    remember: (scope, text) => store.write({ scope, text }),
    async logged(): Promise<readonly SessionEvent[]> {
      return (await session.log.records()).map((record) => record.value);
    },
    async step(): Promise<void> {
      await runtime.registry.events.run(
        AGENT_PRE_STEP,
        {
          runId: 'r1',
          sessionId: 's1',
          turnIndex: 0,
          stepIndex: 0,
          claim: { inputs: [{ type: 'user.message', text: QUESTION }] },
          owesTools: false,
        },
        async () => ({ kind: 'proceed' as const, claim: { inputs: [] } }),
      );
    },
  };
}

function cardsIn(events: readonly AgentEvent[]): readonly AgentEvent[] {
  return events.filter(
    (event) => event.type === '$unknown' && event.unknownType === MEMORY_INJECTED_DISPLAY_TYPE,
  );
}

function displayOf(events: readonly AgentEvent[]): Record<string, unknown> {
  const one = cardsIn(events)[0];
  if (one === undefined || one.type !== '$unknown') {
    throw new Error(
      `没有收到 ${MEMORY_INJECTED_DISPLAY_TYPE}；收到的是：${events.map((e) => e.type).join(', ')}`,
    );
  }
  return (one.payload as Record<string, unknown>)[PRESENTATION_FIELD] as Record<string, unknown>;
}

function injectedCount(logged: readonly SessionEvent[]): number {
  return logged.filter((event) => event.type === 'memory.injected').length;
}

describe('注入进上下文的记忆在转录里看得见', () => {
  it('卡上说得出条数、来路与正文——那正是模型这一步多读到的东西', async () => {
    const made = await fixture();

    await made.step();

    const display = displayOf(made.events);
    const blocks = display.blocks as readonly Record<string, unknown>[];
    const items = (blocks.find((block) => block.kind === 'items')?.items ?? []) as readonly Record<
      string,
      unknown
    >[];

    // 两条记忆一条不少：少一条就是"模型读到了而用户不知道"。
    expect(items).toHaveLength(2);
    expect(items.map((item) => String(item.label)).join('\n')).toContain('飞书审批');
    // 来路是结构化的四档作用域，不是一句笼统的「记忆」——两条来自两个作用域。
    expect(new Set(items.map((item) => String(item.tag))).size).toBe(2);
    expect(String(display.title)).toContain('2');
  });

  it('同一步再跑一次不发第二张卡——判据是"这条已经在上下文里了"，不是进程内的一个标志', async () => {
    const made = await fixture();

    await made.step();
    await made.step();

    expect(cardsIn(made.events)).toHaveLength(1);
    // 幂等本来就在（`injectMemories` 读日志判可见性），这里钉的是卡不许绕过它。
    expect(injectedCount(await made.logged())).toBe(2);
  });

  /**
   * **这一条是变异检验逼出来的。**
   *
   * 把卡上那份记录换成「本次检索到的全部命中」（`hits`）而不是「本次真的注进去的那几条」，
   * 上面三条**照样全绿**——实测过，142 条一条都不红。原因是它们只覆盖了两个极端：
   * 全新（两者相等）与全旧（早返回，两者都是空）。**混合步**才是它们分岔的地方，
   * 而混合步恰恰是最常见的一步：聊到一半模型刚记下一条新的。
   *
   * 分岔的后果说得出口：卡上写着「注入了 3 条」并列出三条正文，而模型这一步其实
   * 只多读到一条——另外两条它上一步就看见了。用户据此判断"它现在知道什么"，判错。
   */
  it('库里有旧的也有新的时，卡上只列这一步真的注进去的那条', async () => {
    const made = await fixture();
    await made.step();
    await made.remember('workspace', '报销超过五千要总监签字');

    await made.step();

    const cards = cardsIn(made.events);
    expect(cards).toHaveLength(2);
    const second = cards[1];
    const display = (second?.type === '$unknown' ? second.payload : {}) as Record<string, unknown>;
    const blocks = (display[PRESENTATION_FIELD] as Record<string, unknown>)
      .blocks as readonly Record<string, unknown>[];
    const items = (blocks.find((block) => block.kind === 'items')?.items ?? []) as readonly Record<
      string,
      unknown
    >[];

    expect(items).toHaveLength(1);
    expect(String(items[0]?.label)).toContain('总监签字');
  });

  it('一条都没检索到时一张卡都不发——「注入了 0 条」是纯噪音', async () => {
    const made = await fixture({ seed: [{ scope: 'user', text: '猫粮放在阳台第二个柜子' }] });

    await made.step();

    expect(cardsIn(made.events)).toEqual([]);
    // 真的什么都没注入，而不是"注了但没发卡"——两者的现象一样，后果不一样。
    expect(injectedCount(await made.logged())).toBe(0);
  });

  it('组合根没给事件出口时照常注入——「没人看」不是「不注入」', async () => {
    const made = await fixture({ wired: false });

    await made.step();

    expect(made.events).toEqual([]);
    expect(injectedCount(await made.logged())).toBeGreaterThan(0);
  });
});

/**
 * **「谁写的」这一栏必须分得出来，因为它有实际后果：用户手写的记忆删不掉。**
 *
 * 卡片上不标出来的话，用户看到一条不合适的记忆、让模型删掉、模型删不掉——而屏幕上
 * 没有任何东西说得出为什么。这一栏就是那句话。
 *
 * 补这条不是为了凑覆盖率：`labelOfSource` 此前**一次都没被跑到**（函数覆盖 75%），
 * 也就是说「模型记的」与「用户写的」这两个字符串真的印对了没有，没有任何一处在守。
 */
describe('记忆卡片标得出谁写的', () => {
  const cardsOf = (records: Parameters<typeof memoryInjectionDisplayEvent>[0]) => {
    const event = memoryInjectionDisplayEvent(records);
    const display = (event as unknown as Record<string, Record<string, unknown>>).payload?.[
      PRESENTATION_FIELD
    ] as { blocks: readonly { items?: readonly Record<string, unknown>[] }[] };
    return display.blocks.flatMap((block) => block.items ?? []);
  };

  it('模型自己记的与用户手写的标成两句不同的话', () => {
    const items = cardsOf([
      { id: 'a', text: '甲', scope: 'user', source: 'model' },
      { id: 'b', text: '乙', scope: 'user', source: 'user' },
    ] as never);

    const states = items.map((one) => one.state);
    // 断「两者不同」而不是断具体文案：文案改一次就得改一次用例，而这条守的是
    // **区分本身**——两句话变成同一句，用户就再也看不出哪条删得掉。
    expect(states[0]).not.toBe(states[1]);
    expect(new Set(states).size).toBe(2);
  });

  it('没写来源的那条不摆这一栏——空着比编一个默认值强', () => {
    const items = cardsOf([{ id: 'c', text: '丙', scope: 'user' }] as never);

    expect(items[0]).not.toHaveProperty('state');
  });
});

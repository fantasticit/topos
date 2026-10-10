/**
 * tasks 3.4–3.7：临近上限的提醒策略。
 *
 * 它挂在 `agent/request` 上（请求已装配、即将发出），**主循环一行不改**——本文件
 * 因此从不启动一次真实运行，只往总线上派发拦截点，能派发得动就证明挂点选对了。
 * 「这个座位是不是那个正确的座位」由 `pressure-current-step.test.ts` 跑真实运行来问。
 *
 * 三条不可退让的性质：
 *
 *  1. **提醒必须带数**：估算值与上限缺一，读的人就无从判断该收尾、该压缩还是该忽略。
 *     它是一条平台通用的 `notice`（码 `CONTEXT_PRESSURE_CODE`），客户端不必认识本包。
 *  2. **只发事件，不动历史**：压缩是另一节的事。这里多做一步，就会和压缩那条路
 *     在同一份历史上打架。
 *  3. **与事后识别分工不混**：`model/overflow.ts` 按错误措辞认「已经撞墙」的那条路
 *     不因本节而改变——两条路都要留着。
 *
 * ## 判据从「裁决」换成了「链条有没有走到底」
 *
 * `agent/request` 没有裁决可返回（`Promise<void>`）——那是**刻意的**：请求到这一刻
 * 已经封印，能改内容的东西全部属于 `agent/pre-step`。因此这里守的那条性质换了
 * 说法但没有变松：从前问"裁决有没有被这条拦截器改坏"，现在问"下游有没有照常
 * 被调到"。两问同一件事——它只是来提个醒的，不许把一次请求截在半路。
 */
import { describe, expect, it, vi } from 'vitest';

import { estimateContextTokens, type EstimatableMessage } from '@/estimate';
import { LIMIT_CONTRADICTED_CODE, limitContradictionMessage } from '@/limit-sanity';
import {
  CONTEXT_LIMIT_ASSUMED_CODE,
  CONTEXT_PRESSURE_CODE,
  PRESSURE_ESTIMATE_FAILED_CODE,
  attachContextPressure,
  pressureNotice,
  type ContextPressureOptions,
} from '@/pressure';
import { AGENT_REQUEST, type RequestPayload } from '@core/loop/events';
import { CONTEXT_OVERFLOW_PHRASES } from '@core/model/overflow';
import { classifyFailure } from '@core/model/retry';
import type { AgentEvent } from '@core/protocol/events';
import { createEventBus, type EventBus } from '@core/registry/events';
import { deriveMessages } from '@core/session/derive';
import type { ModelMessage, ModelRole } from '@core/session/types';

/** 事件流里每一条是什么：临近提醒记为 `pressure`，其余照类型。 */
function kindsOf(events: readonly AgentEvent[]): readonly string[] {
  return events.map((event) =>
    event.type === 'notice' && event.code === CONTEXT_PRESSURE_CODE ? 'pressure' : event.type,
  );
}

function textMessage(role: ModelRole, text: string): EstimatableMessage {
  return { role, content: [{ kind: 'text', text }] };
}

/** 一份估算值约为 `tokens` 的历史（纯 ASCII，按每 4 字符一 token 折算）。 */
function historyOf(tokens: number): readonly EstimatableMessage[] {
  return [textMessage('user', 'a'.repeat(tokens * 4))];
}

/**
 * 同样长度的一段，但**走真投影**——拦截点载荷里那一份就是这个形状（带出身序号）。
 * 只有它才问得出"缺省用的是不是载荷里那一份"。
 */
function sentMessages(tokens: number): readonly ModelMessage[] {
  return deriveMessages('session-1', [
    { seq: 1, value: { type: 'user.message', text: 'a'.repeat(tokens * 4) } },
  ]).messages;
}

const payload: RequestPayload = {
  runId: 'run-1',
  sessionId: 'session-1',
  messages: [],
};

/** 派发一次拦截点，返回**链条有没有走到底**（下游被调到即为真）。 */
async function request(bus: EventBus, at: RequestPayload = payload): Promise<boolean> {
  let reached = false;
  await bus.run(AGENT_REQUEST, at, async (): Promise<void> => {
    reached = true;
  });
  return reached;
}

interface Harness {
  readonly bus: EventBus;
  readonly events: AgentEvent[];
  readonly attach: (
    extra: Partial<ContextPressureOptions>,
  ) => ReturnType<typeof attachContextPressure>;
}

function harness(): Harness {
  const bus = createEventBus();
  const events: AgentEvent[] = [];
  return {
    bus,
    events,
    attach: (extra) =>
      attachContextPressure({
        bus,
        emit: (event) => events.push(event),
        limitTokens: 1000,
        history: () => historyOf(100),
        ...extra,
      }),
  };
}

describe('越阈时发出宿主可见的提醒', () => {
  it('提醒带齐估算值、上限与触发的阈值', async () => {
    const fx = harness();
    const history = historyOf(900);
    fx.attach({ history: () => history });

    await request(fx.bus);

    expect(fx.events).toHaveLength(1);
    const estimated = estimateContextTokens(history).estimatedTokens;
    // 估算值就是估算函数给的那个数，不是另算一份——两处口径分岔，
    // 读的人看到的数字与本端的判据就对不上了。
    expect(fx.events[0]).toEqual({
      type: 'notice',
      level: 'warn',
      code: CONTEXT_PRESSURE_CODE,
      message: `上下文已使用约 ${estimated.toLocaleString('en-US')} / 1,000 token，接近上限。`,
    });
    expect(fx.events[0]).toEqual(pressureNotice(estimated, 1000));
  });

  it('没到阈值一声不吭', async () => {
    const fx = harness();
    fx.attach({ history: () => historyOf(100) });

    await request(fx.bus);

    expect(fx.events).toEqual([]);
  });

  it('阈值可配置，多档各触发一次', async () => {
    const fx = harness();
    let tokens = 500;
    fx.attach({ thresholds: [0.5, 0.9], history: () => historyOf(tokens) });

    await request(fx.bus);
    tokens = 950;
    await request(fx.bus);

    // 每越一档发一条，各自带着越档那一刻的用量。
    expect(fx.events).toEqual([
      pressureNotice(estimateContextTokens(historyOf(500)).estimatedTokens, 1000),
      pressureNotice(estimateContextTokens(historyOf(950)).estimatedTokens, 1000),
    ]);
  });
});

describe('重复触发的去抖', () => {
  it('同一档只提醒一次——每一步都发同一条，宿主只会学会忽略它', async () => {
    const fx = harness();
    fx.attach({ history: () => historyOf(900) });

    await request(fx.bus);
    await request(fx.bus);
    await request(fx.bus);

    expect(fx.events).toHaveLength(1);
  });

  it('用量回落到阈值以下之后再次越阈，会重新提醒', async () => {
    // 这正是压缩完又涨回来的形态。水位只涨不落的话，压缩之后的第二次逼近
    // 就永远不会有人知道。
    const fx = harness();
    let tokens = 900;
    fx.attach({ history: () => historyOf(tokens) });

    await request(fx.bus);
    tokens = 100;
    await request(fx.bus);
    tokens = 900;
    await request(fx.bus);

    expect(fx.events).toHaveLength(2);
  });

  it('去抖按会话分账：另一个会话的第一次越阈照样提醒', async () => {
    const fx = harness();
    fx.attach({ history: () => historyOf(900) });

    await request(fx.bus);
    await request(fx.bus, { ...payload, sessionId: 'session-2' });

    expect(fx.events).toHaveLength(2);
  });
});

describe('只发事件，不做压缩', () => {
  it('请求照常发得出去，历史一条不动', async () => {
    const fx = harness();
    const history = historyOf(900);
    fx.attach({ history: () => history });
    const before = history.map((message) => message.content[0]);

    const reached = await request(fx.bus);

    // 它只是来提个醒的：不许把一次本来发得出去的请求截在半路。
    expect(reached).toBe(true);
    expect(history).toHaveLength(1);
    expect(history.map((message) => message.content[0])).toEqual(before);
    // 发出去的只有提醒，没有任何"我已经压缩了"的动作。
    expect(kindsOf(fx.events)).toEqual(['pressure']);
  });
});

/**
 * **缺省的历史来源是拦截点载荷里那一份**——这一步真正要发出去的内容。
 *
 * 从前的缺省是「组合根现读日志再投影」，而读到的与发出去的之间没有任何机制保证
 * 相等：本步刚认领的输入正是从那条缝里漏掉的。判据落在**数**上——报的那个数必须
 * 等于对载荷本身估出来的数，而不是对某份别的历史估出来的数。
 */
describe('缺省用的就是这一步要发出去的那一份', () => {
  it('不给 history 时，报的数就是对载荷里那份消息估出来的数', async () => {
    const fx = harness();
    const sent = sentMessages(900);
    // `undefined` 覆盖掉夹具那个默认，才问得出"一个都不给的时候用什么"。
    fx.attach({ history: undefined });

    await request(fx.bus, { ...payload, messages: sent });

    expect(fx.events).toHaveLength(1);
    expect(fx.events[0]).toEqual(pressureNotice(estimateContextTokens(sent).estimatedTokens, 1000));
  });

  it('载荷小于阈值时不吭声——它算的确实是载荷，不是别处那份大的', async () => {
    const fx = harness();
    fx.attach({ history: undefined });

    await request(fx.bus, { ...payload, messages: sentMessages(100) });

    expect(fx.events).toEqual([]);
  });
});

describe('可撤销与装配期校验', () => {
  it('卸载后不再发提醒，且撤销是幂等的', async () => {
    const fx = harness();
    const dispose = fx.attach({ history: () => historyOf(900) });

    dispose();
    dispose();
    await request(fx.bus);

    expect(dispose.disposed).toBe(true);
    expect(fx.events).toEqual([]);
    expect(fx.bus.listenerCount(AGENT_REQUEST)).toBe(0);
  });

  it('非法的上限或阈值在装配期就炸，而不是几小时后炸在一次真实运行里', () => {
    const fx = harness();

    expect(() => fx.attach({ limitTokens: 0 })).toThrow();
    expect(() => fx.attach({ limitTokens: 1.5 })).toThrow();
    expect(() => fx.attach({ thresholds: [] })).toThrow();
    expect(() => fx.attach({ thresholds: [1.2] })).toThrow();
    expect(() => fx.attach({ thresholds: [0] })).toThrow();
  });
});

describe('估算本身出错不得终止轮次', () => {
  it('取历史失败时发一条告警通知，运行照常继续', async () => {
    const fx = harness();
    fx.attach({
      history: () => {
        throw new Error('日志读取失败');
      },
    });

    const reached = await request(fx.bus);

    // 静默吞掉是不行的：估算瞎了这件事必须有人知道。但它也不能把一次
    // 本可跑完的运行赔进去——它只是来提个醒的。
    expect(reached).toBe(true);
    expect(fx.events).toEqual([
      {
        type: 'notice',
        level: 'warn',
        message: expect.stringContaining('日志读取失败') as string,
        code: PRESSURE_ESTIMATE_FAILED_CODE,
      },
    ]);
  });

  it('宿主的事件出口抛错也不牵连轮次', async () => {
    const bus = createEventBus();
    const emit = vi.fn(() => {
      throw new Error('宿主炸了');
    });
    attachContextPressure({ bus, emit, limitTokens: 1000, history: () => historyOf(900) });

    const reached = await request(bus);

    expect(reached).toBe(true);
    expect(emit).toHaveBeenCalled();
  });
});

/**
 * **上限是假定来的，就必须说出来。**
 *
 * 绝大多数用户只填端点、密钥、模型名——上下文窗口那一格是空的，而兼容端点既不在
 * 请求前告知窗口、也不随响应回传。组合根在那时给一个保守假定值，好让这块能力
 * 至少说得出一句话；代价是那个数**不是事实**。不说清楚的话，用户会照着一个猜出来
 * 的数去判断"还能聊多久"，而它可能差一个数量级。
 *
 * 判据是**结构化的码 + 那条通知里带着那个数**，不是文案：文案会改，而"有没有人
 * 被告知这是猜的"这件事不许改。
 */
describe('上限是假定值时的诚实交代', () => {
  it('假定来的上限：提醒之后跟一条说明，并带着那个被假定的数', async () => {
    const fx = harness();
    fx.attach({ limitTokens: 1000, limitSource: 'assumed', history: () => historyOf(900) });

    await request(fx.bus);

    expect(kindsOf(fx.events)).toEqual(['pressure', 'notice']);
    const note = fx.events[1] as { level?: string; code?: string; message?: string };
    expect(note.code).toBe(CONTEXT_LIMIT_ASSUMED_CODE);
    expect(note.level).toBe('warn');
    // 带数：只说"这是猜的"而不说猜的是多少，用户没法判断该不该去把它填准。
    expect(note.message).toContain('1000');
  });

  it('上限真的是配来的就不发那条说明——不能让配好了的人以为自己没配', async () => {
    const fx = harness();
    fx.attach({ limitTokens: 1000, limitSource: 'configured', history: () => historyOf(900) });

    await request(fx.bus);

    expect(kindsOf(fx.events)).toEqual(['pressure']);
  });

  it('没说来源时按"配来的"办：这条附加说明是加法，不改既有装配的行为', async () => {
    const fx = harness();
    fx.attach({ limitTokens: 1000, history: () => historyOf(900) });

    await request(fx.bus);

    expect(kindsOf(fx.events)).toEqual(['pressure']);
  });

  it('没越阈时两条都不发——它是提醒的附注，不是每一步都念一遍的免责声明', async () => {
    const fx = harness();
    fx.attach({ limitTokens: 1000, limitSource: 'assumed', history: () => historyOf(100) });

    await request(fx.bus);

    expect(fx.events).toEqual([]);
  });
});

describe('与事后识别的分工', () => {
  it('事后按措辞识别「已经撞墙」的那条路，行为不因本节改动而改变', () => {
    // 事前估算与事后识别是两件事，两件都要留着：估算不准（本地算不出端点的分词），
    // 而事后那条已经赔了一次往返。任何一条被另一条"顺手取代"，都会在真实运行里
    // 表现为——要么反复裁剪一个字段名写错的请求，要么一次本可续跑的运行直接终止。
    const categories = CONTEXT_OVERFLOW_PHRASES.map(
      (phrase) =>
        classifyFailure(Object.assign(new Error(phrase.sample), { status: 400 })).category,
    );

    expect(categories).toEqual(CONTEXT_OVERFLOW_PHRASES.map(() => 'context-overflow'));
  });

  it('事前提醒走的是事件，不伪装成一次失败', async () => {
    const fx = harness();
    fx.attach({ history: () => historyOf(900) });

    await request(fx.bus);

    // 它绝不能长得像一次错误：宿主的失败处置（重试、裁剪、终止）一条都不该被它触发。
    expect(fx.events.some((event) => event.type === 'error')).toBe(false);
    expect(kindsOf(fx.events).every((kind) => kind === 'pressure')).toBe(true);
  });
});

describe('上限已被端点证伪时', () => {
  const found = { configured: 1000, observed: 50_000 };

  it('改发一条证伪留痕（每会话一次），不再发常规提醒，也不截断请求', async () => {
    const fx = harness();
    fx.attach({ history: () => historyOf(900), contradiction: async () => found });

    expect(await request(fx.bus)).toBe(true);
    expect(await request(fx.bus)).toBe(true);
    expect(await request(fx.bus, { ...payload, sessionId: 'session-2' })).toBe(true);

    expect(fx.events).toEqual([
      {
        type: 'notice',
        level: 'warn',
        code: LIMIT_CONTRADICTED_CODE,
        message: limitContradictionMessage(found, false),
      },
      {
        type: 'notice',
        level: 'warn',
        code: LIMIT_CONTRADICTED_CODE,
        message: limitContradictionMessage(found, false),
      },
    ]);
  });

  it('上限是假定值时，留痕按假定值的口径说', async () => {
    const fx = harness();
    fx.attach({ limitSource: 'assumed', contradiction: async () => found });

    await request(fx.bus);

    expect(fx.events).toEqual([
      expect.objectContaining({
        code: LIMIT_CONTRADICTED_CODE,
        message: limitContradictionMessage(found, true),
      }),
    ]);
  });
});

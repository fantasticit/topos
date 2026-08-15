/**
 * tasks 3.4–3.7：临近上限的提醒策略。
 *
 * 它挂在 `agent/pre-step` 上，**主循环一行不改**——本文件因此从不启动一次真实运行，
 * 只往总线上派发拦截点，能派发得动就证明挂点选对了。
 *
 * 三条不可退让的性质：
 *
 *  1. **提醒必须带数**：估算值、上限、触发的阈值三者缺一，宿主就无从决定
 *     「自动压缩」还是「问用户」——而那个决定正是本事件存在的全部理由。
 *  2. **只发事件，不动历史**：压缩是另一节的事。这里多做一步，就会和压缩那条路
 *     在同一份历史上打架。
 *  3. **与事后识别分工不混**：`model/overflow.ts` 按错误措辞认「已经撞墙」的那条路
 *     不因本节而改变——两条路都要留着。
 */
import { describe, expect, it, vi } from 'vitest';

import { estimateContextTokens, type EstimatableMessage } from '@/context/estimate';
import {
  DEFAULT_PRESSURE_THRESHOLDS,
  PRESSURE_ESTIMATE_FAILED_CODE,
  attachContextPressure,
  type ContextPressureOptions,
} from '@/context/pressure';
import { AGENT_PRE_STEP, type PreStepDecision, type PreStepPayload } from '@/loop/events';
import { CONTEXT_OVERFLOW_PHRASES } from '@/model/overflow';
import { classifyFailure } from '@/model/retry';
import type { AgentEvent } from '@/protocol/events';
import { createEventBus, type EventBus } from '@/registry/events';
import type { ModelRole } from '@/session/types';

function textMessage(role: ModelRole, text: string): EstimatableMessage {
  return { role, content: [{ kind: 'text', text }] };
}

/** 一份估算值约为 `tokens` 的历史（纯 ASCII，按每 4 字符一 token 折算）。 */
function historyOf(tokens: number): readonly EstimatableMessage[] {
  return [textMessage('user', 'a'.repeat(tokens * 4))];
}

const payload: PreStepPayload = {
  runId: 'run-1',
  sessionId: 'session-1',
  turnIndex: 0,
  stepIndex: 0,
  claim: { inputs: [] },
  owesTools: false,
};

/** 派发一次拦截点，返回链条走完后的裁决。 */
async function preStep(bus: EventBus, at: PreStepPayload = payload): Promise<PreStepDecision> {
  return bus.run(AGENT_PRE_STEP, at, async () => ({ kind: 'proceed', claim: at.claim }));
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

    await preStep(fx.bus);

    expect(fx.events).toHaveLength(1);
    expect(fx.events[0]).toEqual({
      type: 'context.pressure',
      // 估算值就是估算函数给的那个数，不是另算一份——两处口径分岔，
      // 宿主看到的数字与本端的判据就对不上了。
      estimatedTokens: estimateContextTokens(history).estimatedTokens,
      limitTokens: 1000,
      thresholdRatio: DEFAULT_PRESSURE_THRESHOLDS[0],
      thresholdTokens: 800,
    });
  });

  it('没到阈值一声不吭', async () => {
    const fx = harness();
    fx.attach({ history: () => historyOf(100) });

    await preStep(fx.bus);

    expect(fx.events).toEqual([]);
  });

  it('阈值可配置，多档各触发一次', async () => {
    const fx = harness();
    let tokens = 500;
    fx.attach({ thresholds: [0.5, 0.9], history: () => historyOf(tokens) });

    await preStep(fx.bus);
    tokens = 950;
    await preStep(fx.bus);

    expect(
      fx.events.map((event) => (event.type === 'context.pressure' ? event.thresholdRatio : 0)),
    ).toEqual([0.5, 0.9]);
  });
});

describe('重复触发的去抖', () => {
  it('同一档只提醒一次——每一步都发同一条，宿主只会学会忽略它', async () => {
    const fx = harness();
    fx.attach({ history: () => historyOf(900) });

    await preStep(fx.bus);
    await preStep(fx.bus);
    await preStep(fx.bus);

    expect(fx.events).toHaveLength(1);
  });

  it('用量回落到阈值以下之后再次越阈，会重新提醒', async () => {
    // 这正是压缩完又涨回来的形态。水位只涨不落的话，压缩之后的第二次逼近
    // 就永远不会有人知道。
    const fx = harness();
    let tokens = 900;
    fx.attach({ history: () => historyOf(tokens) });

    await preStep(fx.bus);
    tokens = 100;
    await preStep(fx.bus);
    tokens = 900;
    await preStep(fx.bus);

    expect(fx.events).toHaveLength(2);
  });

  it('去抖按会话分账：另一个会话的第一次越阈照样提醒', async () => {
    const fx = harness();
    fx.attach({ history: () => historyOf(900) });

    await preStep(fx.bus);
    await preStep(fx.bus, { ...payload, sessionId: 'session-2' });

    expect(fx.events).toHaveLength(2);
  });
});

describe('只发事件，不做压缩', () => {
  it('裁决原样透传，历史一条不动', async () => {
    const fx = harness();
    const history = historyOf(900);
    fx.attach({ history: () => history });
    const before = history.map((message) => message.content[0]);

    const decision = await preStep(fx.bus);

    expect(decision).toEqual({ kind: 'proceed', claim: payload.claim });
    expect(history).toHaveLength(1);
    expect(history.map((message) => message.content[0])).toEqual(before);
    // 发出去的只有提醒，没有任何"我已经压缩了"的动作。
    expect(fx.events.map((event) => event.type)).toEqual(['context.pressure']);
  });

  it('链条上游拒绝时，裁决照样是那个拒绝', async () => {
    const fx = harness();
    fx.attach({ history: () => historyOf(900) });
    fx.bus.use(AGENT_PRE_STEP, async (): Promise<PreStepDecision> => ({
      kind: 'reject',
      reason: '预算耗尽',
    }));

    const decision = await preStep(fx.bus);

    expect(decision).toEqual({ kind: 'reject', reason: '预算耗尽' });
  });
});

describe('可撤销与装配期校验', () => {
  it('卸载后不再发提醒，且撤销是幂等的', async () => {
    const fx = harness();
    const dispose = fx.attach({ history: () => historyOf(900) });

    dispose();
    dispose();
    await preStep(fx.bus);

    expect(dispose.disposed).toBe(true);
    expect(fx.events).toEqual([]);
    expect(fx.bus.listenerCount(AGENT_PRE_STEP)).toBe(0);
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

    const decision = await preStep(fx.bus);

    // 静默吞掉是不行的：估算瞎了这件事必须有人知道。但它也不能把一次
    // 本可跑完的运行赔进去——它只是来提个醒的。
    expect(decision).toEqual({ kind: 'proceed', claim: payload.claim });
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

    const decision = await preStep(bus);

    expect(decision).toEqual({ kind: 'proceed', claim: payload.claim });
    expect(emit).toHaveBeenCalled();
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

    await preStep(fx.bus);

    // 它绝不能长得像一次错误：宿主的失败处置（重试、裁剪、终止）一条都不该被它触发。
    expect(fx.events.some((event) => event.type === 'error')).toBe(false);
    expect(fx.events.every((event) => event.type === 'context.pressure')).toBe(true);
  });
});

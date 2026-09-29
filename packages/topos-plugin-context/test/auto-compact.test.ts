/**
 * tasks §6：触发策略——估算越阈时在发请求之前先压一段，且**主循环一行不改**。
 *
 * 本文件全部用例都只往拦截点上派发（压缩那一半在 `AGENT_PRE_STEP`，提醒那一半在
 * 紧接着的 `AGENT_REQUEST`），一次都不启动主循环：若哪天这条策略必须靠循环配合
 * 才成立，这些用例会先在编译或装配上出问题，而不是等到某个宿主发现自己换不掉它。
 */
import { afterEach, describe, expect, it } from 'vitest';

/*
 * **引本包的入口**：`compaction.summary` 的投影规则由 `src/register.ts` 的 import
 * 副作用装上。只引下面那几个模块的话，摘要照样落盘，而"重放出来的历史"会全是空的
 * ——那正是外置之后第一个被逮到的形态。
 */
import '@/index';

import {
  AUTO_COMPACT_FAILED_CODE,
  AUTO_COMPACT_NOTHING_CODE,
  attachAutoCompaction,
} from '@/auto-compact';
import { COMPACTION_SUMMARY_PREFIX } from '@/compact';
import { attachContextPressure } from '@/pressure';
import { AGENT_PRE_STEP, AGENT_REQUEST, type PreStepPayload } from '@core/loop/events';
import type { AgentEvent } from '@core/protocol/events';
import { createRegistry } from '@core/registry/index';
import { deriveMessages } from '@core/session/derive';
import type { SessionEvent } from '@core/session/types';
import { memoryContextEvent } from '@topos/plugin-memory';

import {
  createFakeModelClient,
  openTempSession,
  seedHistory,
  type TempSession,
} from './compaction-support';

let session: TempSession | undefined;

afterEach(async () => {
  await session?.cleanup();
  session = undefined;
});

const PAYLOAD: PreStepPayload = {
  runId: 'r1',
  sessionId: 'sess-1',
  turnIndex: 0,
  stepIndex: 0,
  claim: { inputs: [] },
  owesTools: false,
};

/** 往日志里灌一段长内容，把估算顶过任何合理阈值。 */
async function bloat(log: TempSession['log'], chars = 4_000): Promise<void> {
  await log.append([{ type: 'user.message', text: '很长的粘贴内容。'.repeat(chars / 8) }]);
}

async function typesOf(target: TempSession): Promise<readonly string[]> {
  return (await target.log.records()).map((record) => record.value.type);
}

async function runPreStep(
  registry: ReturnType<typeof createRegistry>,
): Promise<'proceed' | 'reject'> {
  const decision = await registry.events.run(AGENT_PRE_STEP, PAYLOAD, async () => ({
    kind: 'proceed' as const,
    claim: PAYLOAD.claim,
  }));
  return decision.kind;
}

/**
 * 派发**紧接着的那一个**拦截点：请求已装配、即将发出。
 *
 * 两半坐两个座位（压缩在 `agent/pre-step`，提醒在 `agent/request`），而真实循环里
 * 后者总在前者之后派发。要断言"两条策略并存"就得把两次派发都做一遍——只派发前者
 * 的话，提醒那一半根本没有被调到，而用例会安静地在一个空数组上通过。
 */
async function runRequest(registry: ReturnType<typeof createRegistry>): Promise<void> {
  await registry.events.run(
    AGENT_REQUEST,
    { runId: PAYLOAD.runId, sessionId: PAYLOAD.sessionId, messages: [] },
    async (): Promise<void> => undefined,
  );
}

describe('自动压缩：越阈就在发请求之前压一段', () => {
  it.each([false, true])('只在实际回传思考时计入压缩阈值：%s', async (includeReasoning) => {
    session = await openTempSession();
    await session.log.append([
      { type: 'user.message', text: '问题' },
      { type: 'assistant.message', text: '答复', reasoning: 'x'.repeat(120_000), toolCalls: [] },
      { type: 'user.message', text: '继续' },
    ]);
    const registry = createRegistry();
    const llm = createFakeModelClient();
    const thinking = { toggle: { parameter: 'thinking.type' as const, enabled: false } };
    attachAutoCompaction({
      bus: registry.events,
      log: session.log,
      llm,
      model: 'summarizer',
      lifecycleId: 'life-1',
      limitTokens: 1000,
      keepRecentEvents: 1,
      includeReasoning,
      thinking,
    });
    expect(await runPreStep(registry)).toBe('proceed');
    expect(llm.calls).toHaveLength(includeReasoning ? 1 : 0);
    if (includeReasoning) {
      expect(llm.calls[0]?.request.thinking).toEqual(thinking);
    } else {
      expect((await session.log.records()).map((record) => record.value.type)).toEqual([
        'user.message',
        'assistant.message',
        'user.message',
      ]);
    }
  });

  it('触发估算包含当前运行可见的记忆槽', async () => {
    session = await openTempSession();
    await session.log.append([
      { type: 'user.message', text: '短消息' },
      memoryContextEvent({
        text: '本轮记忆'.repeat(160),
        query: '短消息',
        runId: 'r1',
        turnId: 'r1:0',
        records: [],
        budget: { limitTokens: 512, usedTokens: 160, truncated: false },
        fallback: [],
      }),
      { type: 'assistant.message', text: '上一条回答', toolCalls: [] },
    ]);
    const registry = createRegistry();
    attachAutoCompaction({
      bus: registry.events,
      log: session.log,
      llm: createFakeModelClient(),
      model: 'summarizer',
      lifecycleId: 'life-1',
      audience: { runId: 'r1' },
      limitTokens: 100,
      keepRecentEvents: 1,
    });

    expect(await runPreStep(registry)).toBe('proceed');
    expect(await typesOf(session)).toContain('compaction.summary');
  });

  it('估算越过阈值时，这一步开始前历史已经被压过', async () => {
    session = await openTempSession();
    await seedHistory(session.log);
    await bloat(session.log);
    const registry = createRegistry();
    attachAutoCompaction({
      bus: registry.events,
      log: session.log,
      llm: createFakeModelClient({ texts: ['前情：改超时、跑测试。'] }),
      model: 'summarizer',
      lifecycleId: 'life-1',
      limitTokens: 1_000,
      keepRecentEvents: 2,
    });

    expect(await runPreStep(registry)).toBe('proceed');

    const types = await typesOf(session);
    expect(types).toContain('compaction.summary');
    // 结束标记必须在摘要之后——顺序反了就是一条谎报（`compact.ts` 的铁律）。
    expect(types.lastIndexOf('compaction.finished')).toBeGreaterThan(
      types.lastIndexOf('compaction.summary'),
    );
    // 压缩之后的模型历史里，被遮蔽的那段确实不见了。
    const history = deriveMessages('sess-1', await session.log.records());
    const texts = history.messages.map((message) =>
      message.content.map((block) => (block.kind === 'text' ? block.text : '')).join(''),
    );
    // 摘要正文连同**说明性前缀**一起进历史，且前缀来自事件本身而不是投影拼的
    // （§5.5）——所以这里断言的是"某条消息同时含前缀与正文"，不是逐字相等。
    const summaryText = texts.find((text) => text.includes('前情：改超时、跑测试。'));
    expect(summaryText).toBeDefined();
    expect(summaryText).toContain(COMPACTION_SUMMARY_PREFIX);
    expect(texts).not.toContain('把超时改成 30 秒');
  });

  it('没越过阈值时一个字都不写——策略不该在闲时制造日志', async () => {
    session = await openTempSession();
    await seedHistory(session.log);
    const before = await typesOf(session);
    const registry = createRegistry();
    attachAutoCompaction({
      bus: registry.events,
      log: session.log,
      llm: createFakeModelClient(),
      model: 'summarizer',
      lifecycleId: 'life-1',
      limitTokens: 1_000_000,
    });

    expect(await runPreStep(registry)).toBe('proceed');

    expect(await typesOf(session)).toEqual(before);
  });

  it('只挂提醒、不挂自动压缩时：事件照发，历史一条不动', async () => {
    session = await openTempSession();
    await seedHistory(session.log);
    await bloat(session.log);
    const before = await typesOf(session);
    const events: AgentEvent[] = [];
    const registry = createRegistry();
    const records = await session.log.records();
    attachContextPressure({
      bus: registry.events,
      emit: (event) => events.push(event),
      limitTokens: 1_000,
      history: () => deriveMessages('sess-1', records).messages,
    });

    expect(await runPreStep(registry)).toBe('proceed');
    await runRequest(registry);

    // 这就是「等用户确认」那条路：宿主收到提醒，历史原封不动。
    expect(events.map((event) => event.type)).toContain('context.pressure');
    expect(await typesOf(session)).toEqual(before);
  });

  it('压缩失败不终止轮次：降级为带原因的通知，这一步照常继续', async () => {
    session = await openTempSession();
    await seedHistory(session.log);
    await bloat(session.log);
    const events: AgentEvent[] = [];
    const registry = createRegistry();
    attachAutoCompaction({
      bus: registry.events,
      log: session.log,
      llm: createFakeModelClient({ fails: new Error('端点炸了') }),
      model: 'summarizer',
      lifecycleId: 'life-1',
      limitTokens: 1_000,
      keepRecentEvents: 2,
      emit: (event) => events.push(event),
    });

    // 关键断言：裁决仍是 proceed。一次压缩没做成，最坏也就是这一步带着长历史去撞
    // 上限——与没有压缩时一模一样；把轮次打死则是凭空多出来的损失。
    expect(await runPreStep(registry)).toBe('proceed');

    const codes = events.map((event) => (event.type === 'notice' ? event.code : undefined));
    expect(codes).toContain(AUTO_COMPACT_FAILED_CODE);
    // 失败不得留下摘要，但要留下可检测的收场标记。
    const types = await typesOf(session);
    expect(types).not.toContain('compaction.summary');
    expect(types).toContain('compaction.finished');
  });

  it('保留窗口自己就超限时如实说出来，而不是假装压过了', async () => {
    session = await openTempSession();
    await seedHistory(session.log);
    await bloat(session.log);
    const events: AgentEvent[] = [];
    const registry = createRegistry();
    attachAutoCompaction({
      bus: registry.events,
      log: session.log,
      llm: createFakeModelClient(),
      model: 'summarizer',
      lifecycleId: 'life-1',
      limitTokens: 1_000,
      /*
       * 保留窗口大到覆盖全部历史：没有任何东西可以安全遮蔽。
       *
       * **两个上限都要抬**：窗口由条数与 token 共同划定，谁先到算谁（那条 token
       * 上限是被实测逼出来的——只按条数留，「大头就在最近几条里」时压缩系统性无效
       * 且不报错，压完反而变大）。只抬条数的话，`keepRecentTokens` 的缺省
       * （上限的三成 = 300）会先到，于是窗口之外仍有东西可压，这条用例问的那个
       * 状态根本没被构造出来。
       */
      keepRecentEvents: 1_000,
      keepRecentTokens: 1_000_000,
      emit: (event) => events.push(event),
    });

    expect(await runPreStep(registry)).toBe('proceed');

    expect(events.map((event) => (event.type === 'notice' ? event.code : undefined))).toContain(
      AUTO_COMPACT_NOTHING_CODE,
    );
    expect(await typesOf(session)).not.toContain('compaction.summary');
  });

  it('卸载之后不再压缩，且撤销是幂等的', async () => {
    session = await openTempSession();
    await seedHistory(session.log);
    await bloat(session.log);
    const registry = createRegistry();
    const detach = attachAutoCompaction({
      bus: registry.events,
      log: session.log,
      llm: createFakeModelClient(),
      model: 'summarizer',
      lifecycleId: 'life-1',
      limitTokens: 1_000,
      keepRecentEvents: 2,
    });
    const before = await typesOf(session);

    detach();
    detach();
    expect(detach.disposed).toBe(true);
    expect(await runPreStep(registry)).toBe('proceed');

    expect(await typesOf(session)).toEqual(before);
  });

  it('非法配置在装配期就炸，而不是等到第一次逼近上限', async () => {
    session = await openTempSession();
    const registry = createRegistry();
    const base = {
      bus: registry.events,
      log: session.log,
      llm: createFakeModelClient(),
      model: 'm',
      lifecycleId: 'life-1',
    };

    expect(() => attachAutoCompaction({ ...base, limitTokens: 0 })).toThrow(RangeError);
    expect(() => attachAutoCompaction({ ...base, limitTokens: 100, threshold: 0 })).toThrow(
      RangeError,
    );
    expect(() => attachAutoCompaction({ ...base, limitTokens: 100, keepRecentEvents: -1 })).toThrow(
      RangeError,
    );
  });
});

describe('自动压缩与提醒可以同时挂', () => {
  it('两条策略并存时：既发提醒，也真的压了', async () => {
    session = await openTempSession();
    await seedHistory(session.log);
    await bloat(session.log);
    const events: AgentEvent[] = [];
    const registry = createRegistry();
    const snapshot: readonly { seq: number; value: SessionEvent }[] = await session.log.records();
    attachContextPressure({
      bus: registry.events,
      emit: (event) => events.push(event),
      limitTokens: 1_000,
      history: () => deriveMessages('sess-1', snapshot).messages,
    });
    attachAutoCompaction({
      bus: registry.events,
      log: session.log,
      llm: createFakeModelClient(),
      model: 'summarizer',
      lifecycleId: 'life-1',
      limitTokens: 1_000,
      keepRecentEvents: 2,
      emit: (event) => events.push(event),
    });

    expect(await runPreStep(registry)).toBe('proceed');
    await runRequest(registry);

    expect(events.map((event) => event.type)).toContain('context.pressure');
    expect(await typesOf(session)).toContain('compaction.summary');
  });
});

/**
 * **第二次压缩不许留下两份摘要。**
 *
 * 上一份摘要站在最前面，序号却比它后面的幸存者都大。第二次压缩的保留窗口若伸进那些
 * 幸存者里，按"窗口前那一条"取切点就会小于上一份摘要的序号：上一份摘要在投影里活下来，
 * 新摘要却是从原始早期历史重新写的——模型手里两份内容重叠的摘要，各带一节「下一步待办」。
 */
describe('连续两次自动压缩', () => {
  it('第二次把上一份摘要一并遮蔽，历史里只剩一份摘要，且新摘要读到了旧摘要', async () => {
    session = await openTempSession();
    await session.log.append([
      { type: 'user.message', text: '很长的需求。'.repeat(700) },
      { type: 'assistant.message', text: '很长的分析。'.repeat(700), toolCalls: [] },
      { type: 'user.message', text: '继续一' },
      { type: 'assistant.message', text: '好的一', toolCalls: [] },
      { type: 'user.message', text: '继续二' },
      { type: 'assistant.message', text: '好的二', toolCalls: [] },
    ]);
    const registry = createRegistry();
    const llm = createFakeModelClient({ texts: ['第一层摘要', '第二层摘要'] });
    attachAutoCompaction({
      bus: registry.events,
      log: session.log,
      llm,
      model: 'summarizer',
      lifecycleId: 'life-1',
      limitTokens: 2_000,
      keepRecentEvents: 4,
    });

    expect(await runPreStep(registry)).toBe('proceed');
    expect(llm.calls).toHaveLength(1);

    // 又灌进一大段，再次越阈。保留窗口（4 条）会伸进第一次压缩留下的幸存者里。
    await bloat(session.log, 8_000);
    expect(await runPreStep(registry)).toBe('proceed');
    expect(llm.calls).toHaveLength(2);

    const texts = deriveMessages('sess-1', await session.log.records()).messages.map((message) =>
      message.content.map((block) => (block.kind === 'text' ? block.text : '')).join(''),
    );
    expect(texts.filter((text) => text.includes(COMPACTION_SUMMARY_PREFIX))).toHaveLength(1);
    expect(texts.some((text) => text.includes('第二层摘要'))).toBe(true);
    expect(texts.some((text) => text.includes('第一层摘要'))).toBe(false);

    // 第二份摘要的输入里有第一份——否则第一次压缩之前的内容就丢了。
    const secondPrompt = JSON.stringify(llm.calls[1]?.request.messages);
    expect(secondPrompt).toContain('第一层摘要');
  });
});

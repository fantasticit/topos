/**
 * tasks §6：触发策略——估算越阈时在发请求之前先压一段，且**主循环一行不改**。
 *
 * 本文件全部用例都只往 `AGENT_PRE_STEP` 派发拦截点，一次都不启动主循环：
 * 若哪天这条策略必须靠循环配合才成立，这些用例会先在编译或装配上出问题，
 * 而不是等到某个宿主发现自己换不掉它。
 */
import { afterEach, describe, expect, it } from 'vitest';

import {
  AUTO_COMPACT_FAILED_CODE,
  AUTO_COMPACT_NOTHING_CODE,
  attachAutoCompaction,
} from '@/context/auto-compact';
import { COMPACTION_SUMMARY_PREFIX } from '@/context/compact';
import { attachContextPressure } from '@/context/pressure';
import { AGENT_PRE_STEP, type PreStepPayload } from '@/loop/events';
import type { AgentEvent } from '@/protocol/events';
import { createRegistry } from '@/registry/index';
import { deriveMessages } from '@/session/derive';
import type { SessionEvent } from '@/session/types';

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

describe('自动压缩：越阈就在发请求之前压一段', () => {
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
      // 保留窗口大到覆盖全部历史：没有任何东西可以安全遮蔽。
      keepRecentEvents: 1_000,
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

    expect(events.map((event) => event.type)).toContain('context.pressure');
    expect(await typesOf(session)).toContain('compaction.summary');
  });
});

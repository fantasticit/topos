/**
 * **配置的上下文上限对不对，端点其实已经回答过了。**
 *
 * ## 被这条用例钉住的那次实测
 *
 * 用户在模型档案里把上下文窗口填成 `10000`，而那个模型的真实窗口是 1,048,576——
 * 差一百倍。后果是连锁的，而且**没有任何一处说话**：
 *
 * - 8000 token（阈值 0.8）就触发压缩，可实际用量离真上限还有 0.8%；
 * - 每一步都在折叠历史、每一步都喊"接近上限"；
 * - 而端点一直在如实回报「这次我吃了 13,423 个输入 token 并且成功了」。
 *
 * 两个数字摆在同一份日志里互相矛盾，却谁都没看它们一眼。
 *
 * ## 判据是硬的
 *
 * 端点**成功处理**过的输入 token 数不可能超过它真实的窗口——物理约束，不是经验规律。
 * 所以「实测 > 配置」一定意味着配置填小了，零误报。反过来不成立，因此只报这一个方向。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { COMPACTION_SUMMARY_EVENT } from '@/events';
import { attachAutoCompaction } from '@/auto-compact';
import {
  LIMIT_CONTRADICTED_CODE,
  limitContradictionMessage,
  limitContradictionOf,
} from '@/limit-sanity';
import { AGENT_PRE_STEP, type PreStepPayload } from '@core/loop/events';
import type { AgentEvent } from '@core/protocol/events';
import { createRegistry } from '@core/registry/index';
import type { SessionEvent } from '@core/session/types';
import type { StoredRecord } from '@core/store/types';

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

function settled(
  seq: number,
  inputTokens: number,
  status: 'ok' | 'error' = 'ok',
): StoredRecord<SessionEvent> {
  return {
    seq,
    value: {
      type: 'run.settled',
      runId: 'r1',
      status,
      steps: 1,
      usage: { inputTokens, outputTokens: 10, wallMs: 1 },
    },
  } as unknown as StoredRecord<SessionEvent>;
}

describe('端点已经吃下去过的量证伪了配置的上限', () => {
  it('实测超过配置即报出矛盾，并带上两个数', () => {
    expect(limitContradictionOf([settled(1, 13_423)], 10_000)).toEqual({
      configured: 10_000,
      observed: 13_423,
    });
  });

  it('实测没超过就不报——没超过不代表填对了，只代表还没有证据', () => {
    expect(limitContradictionOf([settled(1, 9_000)], 10_000)).toBeUndefined();
  });

  it('取的是最大的那次，不是最后一次', () => {
    expect(limitContradictionOf([settled(1, 13_423), settled(2, 500)], 10_000)?.observed).toBe(
      13_423,
    );
  });

  /**
   * **失败的那次不算数**：它可能正是因为撞了上限而被端点拒绝，那个 `inputTokens`
   * 说明不了"端点吃得下这么多"——拿它当证据会把一次真实的超限误报成配置错误。
   */
  it('失败的运行不作为证据', () => {
    expect(limitContradictionOf([settled(1, 99_999, 'error')], 10_000)).toBeUndefined();
  });
});

/** 一次多步运行的收场记录：`usage` 是各步之和，`peakInputTokens` 才是单次最大。 */
function multiStep(
  seq: number,
  totalInput: number,
  steps: number,
  peakInputTokens?: number,
): StoredRecord<SessionEvent> {
  return {
    seq,
    value: {
      type: 'run.settled',
      runId: 'r1',
      status: 'ok',
      steps,
      usage: { inputTokens: totalInput, outputTokens: 10, wallMs: 1 },
      ...(peakInputTokens === undefined ? {} : { peakInputTokens }),
    },
  } as unknown as StoredRecord<SessionEvent>;
}

/**
 * **总和不是单次**：工具循环每一步重发整段历史，二十步、每步十万，`usage.inputTokens`
 * 就是两百万。实测现场是缺省假定的 1,000,000 窗口被这个总和"证伪"，提示说"一次请求
 * 吃下了两百万"，随后提醒与自动压缩一起静音。
 */
describe('只拿单次请求的量作证据，不拿一次运行的总和', () => {
  it('多步运行的总和超过上限、单次没超过：不报', () => {
    expect(limitContradictionOf([multiStep(1, 2_000_000, 20, 120_000)], 1_000_000)).toBeUndefined();
  });

  it('单次最大值超过上限：照报，报的是单次那个数', () => {
    expect(limitContradictionOf([multiStep(1, 2_000_000, 20, 1_200_000)], 1_000_000)).toEqual({
      configured: 1_000_000,
      observed: 1_200_000,
    });
  });

  it('没有 peakInputTokens 的多步老记录说明不了单次多大：跳过', () => {
    expect(limitContradictionOf([multiStep(1, 2_000_000, 20)], 1_000_000)).toBeUndefined();
  });

  it('单步老记录的总和就是单次，缓存命中也算进那一次的输入', () => {
    const record = {
      seq: 1,
      value: {
        type: 'run.settled',
        runId: 'r1',
        status: 'ok',
        steps: 1,
        usage: { inputTokens: 3_000, cacheReadTokens: 9_000, outputTokens: 10, wallMs: 1 },
      },
    } as unknown as StoredRecord<SessionEvent>;
    expect(limitContradictionOf([record], 10_000)?.observed).toBe(12_000);
  });
});

describe('矛盾提示分清"填的"与"猜的"', () => {
  const found = { configured: 1_000_000, observed: 1_200_000 };

  it('假定值不说成用户填的', () => {
    const message = limitContradictionMessage(found, true);
    expect(message).toContain('没有填上下文窗口');
    expect(message).not.toContain('填的是');
  });

  it('配置值照旧说"填的是"', () => {
    expect(limitContradictionMessage(found)).toContain('填的是 1,000,000');
  });
});

describe('上限被证伪时不压缩', () => {
  /**
   * **压缩是不可逆的**——它把真实历史换成一段摘要。按一个已知是错的上限去做这件事，
   * 损失实打实，收益是零：真实窗口还空着 99%。
   */
  it('照旧越阈值，但一个字都不折叠，并说清为什么', async () => {
    session = await openTempSession();
    await seedHistory(session.log);
    await session.log.append([
      { type: 'user.message', text: '很长的粘贴内容。'.repeat(600) },
      // 端点成功吃下了远超"上限"的量——这就是那份证据。
      {
        type: 'run.settled',
        runId: 'r0',
        status: 'ok',
        steps: 1,
        usage: { inputTokens: 13_423, outputTokens: 10, wallMs: 1 },
      } as unknown as SessionEvent,
    ]);

    const events: AgentEvent[] = [];
    const registry = createRegistry();
    attachAutoCompaction({
      bus: registry.events,
      log: session.log,
      llm: createFakeModelClient(),
      model: 'summarizer',
      lifecycleId: 'life-1',
      limitTokens: 10_000,
      // 阈值压低到必然越过：这条用例问的是"越阈之后被证伪拦住"，不是"越没越阈"。
      threshold: 0.1,
      emit: (event) => events.push(event),
    });

    await registry.events.run(AGENT_PRE_STEP, PAYLOAD, async () => ({
      kind: 'proceed' as const,
      claim: PAYLOAD.claim,
    }));

    const codes = events.map((event) => (event.type === 'notice' ? event.code : undefined));
    expect(codes).toContain(LIMIT_CONTRADICTED_CODE);
    // 判据落在**日志内容**上，不落在"发过通知"上：说了却照压才是最坏的那种。
    expect(
      (await session.log.records()).map((one) =>
        one.value.type === 'extension' ? one.value.extType : one.value.type,
      ),
    ).not.toContain(COMPACTION_SUMMARY_EVENT);
  });
});

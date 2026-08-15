/**
 * tasks 7.1 / 7.2：上下文管理接在**真的能跑的一次运行**上。
 *
 * 假端点在这里不是"省事的替身"——它是被测场景本身：一个**按请求大小真的报上下文
 * 超限**的端点。只有它在，"压缩让运行撑过去了"这句话才有对照物；否则用例只能断言
 * "压缩函数被调用过"，那和没测一样。
 *
 * 两条必须写明的既有事实：
 *
 *  1. P3 的模型客户端**已经有一条被动兜底**——撞上限后裁一次历史重试
 *     （`retry.ts` 的 `trim-history`）。因此"关掉压缩"的对照组不会当场死掉，
 *     它会以**降级**的形态活下来。主动压缩的价值不是"能活"，而是**请求一次就过、
 *     且被拿掉的那段有摘要顶着**；裁剪则是无声地少给模型几条消息，什么也没留下。
 *  2. 端点上限与配置上限**必须是同一种货币**。这里两边都用 `estimateContextTokens`
 *     计量，与真实部署一致（宿主把模型文档上的窗口填进 `limitTokens`）。混用
 *     字符数与 token 数会让用例测出一堆与现实无关的结论。
 */
import { afterEach, describe, expect, it } from 'vitest';

import {
  COMPACTION_SUMMARY_PREFIX,
  estimateContextTokens,
  reapOrphanCompactions,
  scanCompactionLocks,
} from '@/context/index';
import type { ModelStreamChunk, ModelTransport, TransportRequest } from '@/model/types';
import type { SessionEvent } from '@/session/types';

import { makeAgentFixture, type AgentFixture } from './support/agent-fixture';
import { userInput } from '../loop/support';

let fixture: AgentFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

const USAGE = { inputTokens: 10, outputTokens: 4, cacheReadTokens: 0, cacheWriteTokens: 0 };

interface LimitedTransport extends ModelTransport {
  /** 每次请求的估算 token 数，按到达顺序。 */
  readonly sizes: number[];
  /** 被上限挡回去的次数。 */
  readonly rejections: { count: number };
}

/**
 * 一个**按请求大小报上下文超限**的端点替身。
 *
 * 报错的形状照抄 `model/overflow.ts` 里那条**本仓库实测**的原文（deepseek 的
 * OpenAI 兼容路径），而不是自己编一句——编的那句会让用例在措辞表变动时依然通过，
 * 而那正是措辞表最需要被守住的时候。
 */
function limitedTransport(limitTokens: number): LimitedTransport {
  const sizes: number[] = [];
  const rejections = { count: 0 };
  return {
    id: 'limited',
    sizes,
    rejections,
    async *stream(request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      const size = estimateContextTokens(request.messages).estimatedTokens;
      sizes.push(size);
      if (size > limitTokens) {
        rejections.count += 1;
        throw Object.assign(
          new Error(
            "This model's maximum context length is 1048576 tokens. However, you requested more. " +
              'Please reduce the length of the messages or completion.',
          ),
          { status: 400 },
        );
      }
      yield { type: 'message_start', messageId: 'm-1' };
      yield { type: 'text_delta', text: '好了。' };
      yield { type: 'stop', reason: 'end_turn' };
      yield { type: 'usage', usage: USAGE };
    },
  };
}

/** 灌一段历史，返回它的估算大小，便于用例把上限定在它两侧。 */
async function seedHistory(target: AgentFixture, turns: number): Promise<void> {
  const events: SessionEvent[] = [];
  for (let index = 0; index < turns; index += 1) {
    events.push({ type: 'user.message', text: `第 ${index} 问：${'很长的粘贴内容。'.repeat(8)}` });
    events.push({ type: 'assistant.message', text: `第 ${index} 答：知道了。` });
  }
  await target.session.log.append(events);
}

describe('集成：逼近上限的长会话', () => {
  it('开着自动压缩：请求一次就过，历史里留下摘要，运行正常跑完', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    await seedHistory(fixture, 8);
    const transport = limitedTransport(2_000);
    const agent = fixture.agent({
      transport,
      systemPrompt: false,
      // 触发点低于端点上限：压缩要在**撞墙之前**发生，而不是撞了再补救。
      context: { mode: 'auto', limitTokens: 900, lifecycleId: 'life-1', keepRecentEvents: 4 },
    });

    const result = await agent.start({ input: userInput('接着说') });

    expect(result.status).toBe('ok');
    expect((await fixture.records()).map((event) => event.type)).toContain('compaction.summary');
    // **一次就过**：端点一次都没把请求挡回去（摘要那次调用也算在内）。
    expect(transport.rejections.count).toBe(0);
  });

  it('压缩之后进上下文的是摘要，不是被腰斩的历史', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    await seedHistory(fixture, 8);
    const agent = fixture.agent({
      transport: limitedTransport(2_000),
      systemPrompt: false,
      context: { mode: 'auto', limitTokens: 900, lifecycleId: 'life-1', keepRecentEvents: 4 },
    });

    await agent.start({ input: userInput('接着说') });

    const summary = (await fixture.records()).find((event) => event.type === 'compaction.summary');
    const text = summary?.type === 'compaction.summary' ? summary.summary : '';
    // 说明性前缀写在**事件里**（§5.5）：重放日志能逐字重建模型当时看到的文本。
    expect(text).toContain(COMPACTION_SUMMARY_PREFIX);
  });

  it('关掉压缩的对照组：同一段历史整份发出去，日志里什么也没留下', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    await seedHistory(fixture, 8);
    const transport = limitedTransport(2_000);
    const agent = fixture.agent({ transport, systemPrompt: false });

    const result = await agent.start({ input: userInput('接着说') });

    expect(result.status).toBe('ok');
    const types = (await fixture.records()).map((event) => event.type);
    expect(types).not.toContain('compaction.summary');
    // 对照的要点：它**也**跑完了，但发出去的请求整整大了一截——真实上限再低一点，
    // 大的那一份就发不出去了。
    expect(transport.sizes[0] ?? 0).toBeGreaterThan(500);
  });
});

describe('集成：历史已经远超窗口时，压缩救不回来', () => {
  /**
   * **这是一条如实记录限制的用例，不是缺陷复现。**
   *
   * 摘要那次调用要把「被遮蔽的那段」发给模型——历史已经远超窗口时，那段本身就发不出去。
   * 于是压缩失败，运行只能退回 P3 的被动裁剪。会出现这种局面的场合是真实的：
   * 一次巨大的工具输出、或者在一段早已长起来的会话上**才刚刚**打开压缩。
   *
   * 结局是**运行终止**——压缩没救回来，P3 的被动裁剪也没有。真正的解法
   * （分块摘要、或先裁再摘）不在 P4 范围内。钉住它是为了让这件事有人知道，
   * 而不是等某天在生产上撞见。
   */
  it('摘要调用自身被上限挡回去：压缩记为失败，运行带原因终止（不是静默失败）', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    await seedHistory(fixture, 40);
    const transport = limitedTransport(600);
    const agent = fixture.agent({
      transport,
      systemPrompt: false,
      context: { mode: 'auto', limitTokens: 500, lifecycleId: 'life-1', keepRecentEvents: 4 },
    });

    const result = await agent.start({ input: userInput('接着说') });

    const types = (await fixture.records()).map((event) => event.type);
    // 没有摘要，但有一条**可检测的收场标记**——失败不许把锁悬着装死。
    expect(types).not.toContain('compaction.summary');
    expect(types).toContain('compaction.finished');
    // **运行确实死了**，而且死得明明白白：这一段历史就是发不出去，压缩帮不上忙，
    // P3 的被动裁剪也救不回来。把这里写成 'ok' 会是一句谎话。
    expect(result.status).toBe('error');
  });
});

describe('集成：进程死在锁中间', () => {
  it('重启后旧锁是孤儿：可判定未完成、可回收，回收之后压缩照常进行', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    await seedHistory(fixture, 4);
    // 手写一条未闭合的开始标记，形态与"进程死在写摘要之前"一模一样。
    await fixture.session.log.append([
      {
        type: 'compaction.started',
        compactionId: 'c-dead',
        lifecycleId: 'life-old',
        candidateSeq: 3,
        throughSeq: 3,
        instruction: '把上面这段压成摘要。',
      },
    ]);

    const open = scanCompactionLocks(await fixture.session.log.records(), 'life-new');

    // 换了生命周期标识 = 换了进程：这把锁不会再有人来闭合它。
    expect(open).toHaveLength(1);
    expect(open[0]?.orphan).toBe(true);
    expect(open[0]?.summaryWritten).toBe(false);

    await reapOrphanCompactions({ log: fixture.session.log, lifecycleId: 'life-new' });

    // 回收动作**本身留痕**：悄悄清掉锁等于把事故现场抹掉。
    const after = await fixture.session.log.records();
    expect(after.filter((record) => record.value.type === 'compaction.finished')).toHaveLength(1);
    expect(scanCompactionLocks(after, 'life-new')).toEqual([]);

    // 回收之后新的压缩不再被挡住。
    const agent = fixture.agent({
      transport: limitedTransport(2_000),
      systemPrompt: false,
      context: { mode: 'auto', limitTokens: 200, lifecycleId: 'life-new', keepRecentEvents: 2 },
    });
    const result = await agent.start({ input: userInput('继续') });

    expect(result.status).toBe('ok');
    expect((await fixture.records()).some((event) => event.type === 'compaction.summary')).toBe(
      true,
    );
  });
});

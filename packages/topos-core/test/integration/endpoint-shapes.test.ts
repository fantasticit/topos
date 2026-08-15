import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { createModelClient } from '@/model/client';
import {
  CONTEXT_OVERFLOW_PHRASES,
  isContextOverflowMessage,
  normalizeTransportUsage,
} from '@/model/index';
import { classifyFailure } from '@/model/retry';
import { ModelError, type ModelStreamChunk, type ModelTransport } from '@/model/types';

import { messagesOf } from '../model/support';
import { replayEvents, type UsageObservation } from './support/messages-transport';

/**
 * **录制回归**：真端点的响应形态被钉在一份 fixture 里，不联网也能跑。
 *
 * 冒烟（`test/smoke/live.test.ts`）只有在配好端点时才跑，于是「端点换了个形态」这件事
 * 平时没有任何东西会发现——直到某次真的要用它。本文件补上那个缺口：它重放录制下来的
 * 原始 SSE 事件，断言我们的传输层与客户端仍能从中取出文本、工具调用、终止原因与四项用量。
 *
 * fixture 是**真的从端点收下来的**，不是手写的期望值：手写的期望值只能证明我们记得
 * 自己当初怎么想，证明不了端点当初怎么答。
 */
const fixtureDir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'endpoint');

function loadFixture<T>(name: string): T {
  return JSON.parse(readFileSync(path.join(fixtureDir, name), 'utf8')) as T;
}

const recorded = loadFixture<{
  readonly endpoint: string;
  readonly events: readonly unknown[];
}>('anthropic-compat-tool-use.json');

/** 同一前缀的**第二次**调用：前缀命中了缓存。第一次的用量记在 `firstCallUsage`。 */
const cacheHit = loadFixture<{
  readonly firstCallUsage: {
    readonly start: Record<string, number>;
    readonly delta: Record<string, number>;
  };
  readonly events: readonly unknown[];
}>('anthropic-compat-cache-hit.json');

const errors = loadFixture<{
  readonly cases: readonly {
    readonly case: string;
    readonly status: number;
    readonly body: { readonly error: { readonly message: string } };
    readonly expectedCategory: string;
  }[];
}>('anthropic-compat-errors.json');

function replayTransport(observed: UsageObservation[]): ModelTransport {
  return {
    id: 'recorded',
    async *stream(): AsyncIterable<ModelStreamChunk> {
      yield* replayEvents(recorded.events, {
        fill: [],
        onUsage: (observation) => observed.push(observation),
      });
    },
  };
}

describe('真端点响应形态的录制回归', () => {
  it('录制的流能一路走到工具调用与四项用量，不需要任何补零', async () => {
    const observed: UsageObservation[] = [];
    const client = createModelClient({ transport: replayTransport(observed) });

    const outcome = await client.call({
      model: 'recorded',
      messages: messagesOf([{ type: 'user.message', text: '读一下 notes.md' }]),
    });

    expect(outcome.result.stopReason).toBe('tool_use');
    expect(outcome.result.toolCalls.map((call) => call.name)).toEqual(['Read']);
    // 工具入参是从若干条 input_json_delta 拼回来的，拼错一个字符就解析不出对象。
    expect(outcome.result.toolCalls[0]?.input).toEqual({ path: 'notes.md' });
    expect(outcome.result.usage.inputTokens).toBeGreaterThan(0);
    expect(outcome.result.usage.outputTokens).toBeGreaterThan(0);
    // 7.2b：这个端点四项全给，因此补零清单必须是空的。
    // 非空即意味着我们在替一个本来给了用量的端点编数字。
    expect(observed.at(-1)?.filled).toEqual([]);
    expect(observed.at(-1)?.reported).toEqual([
      'cache_creation_input_tokens',
      'cache_read_input_tokens',
      'input_tokens',
      'output_tokens',
    ]);
  });

  it('缓存命中的那一次：读取量非零，且它是从 input_tokens 里移出去的', async () => {
    const observed: UsageObservation[] = [];
    const client = createModelClient({
      transport: {
        id: 'recorded-cache-hit',
        async *stream(): AsyncIterable<ModelStreamChunk> {
          yield* replayEvents(cacheHit.events, {
            fill: [],
            onUsage: (observation) => observed.push(observation),
          });
        },
      },
    });

    const outcome = await client.call({
      model: 'recorded',
      messages: messagesOf([{ type: 'user.message', text: '再问一次' }]),
    });

    // 首次为 0、第二次非零——**「不支持缓存」与「这次没命中」的区别就在这里**，
    // 而这正是 `normalizeTransportUsage` 存在的理由。
    expect(cacheHit.firstCallUsage.start.cache_read_input_tokens).toBe(0);
    expect(outcome.result.usage.cacheReadTokens).toBeGreaterThan(0);
    // 两次的「输入 + 缓存读」相等：命中的前缀是被移走的，不是额外加上的。
    // 把 input_tokens 当成"这次读了多少上下文"，在命中时会低估一个数量级。
    const firstTotal =
      (cacheHit.firstCallUsage.start.input_tokens ?? 0) +
      (cacheHit.firstCallUsage.start.cache_read_input_tokens ?? 0);
    expect(outcome.result.usage.inputTokens + outcome.result.usage.cacheReadTokens).toBe(
      firstTotal,
    );
    // 该端点不报缓存写入量，但它**回了这个字段**，所以仍然不算补零。
    expect(outcome.result.usage.cacheWriteTokens).toBe(0);
    expect(observed.at(-1)?.filled).toEqual([]);
  });

  it('用量由两条事件各给一半：只读其中一条会得到 output_tokens 为 0', async () => {
    // 第二个样本（第一个是工具调用那份）：输入侧在 `message_start`，输出侧在
    // `message_delta`。只读前者会把一次真实的生成记成"零输出"，看起来像免费调用。
    const start = cacheHit.events.find(
      (event) => (event as { type?: string }).type === 'message_start',
    ) as { message: { usage: Record<string, number> } };
    const delta = cacheHit.events.find(
      (event) => (event as { type?: string }).type === 'message_delta',
    ) as { usage: Record<string, number> };

    expect(start.message.usage.output_tokens).toBe(0);
    expect(delta.usage.output_tokens).toBeGreaterThan(0);
    expect(delta.usage.input_tokens).toBe(start.message.usage.input_tokens);
  });

  it('思考增量与正文增量分成两个通道交付，不混进同一段文本', async () => {
    const observed: UsageObservation[] = [];
    const chunks = [...replayEvents(recorded.events, { fill: [] })];

    expect(chunks.some((chunk) => chunk.type === 'reasoning_delta')).toBe(true);
    expect(chunks.filter((chunk) => chunk.type === 'tool_call_start')).toHaveLength(1);
    expect(chunks.at(-1)?.type).toBe('usage');
    expect(observed).toEqual([]);
  });
});

describe('上下文超限的措辞表（tasks 7.2a）', () => {
  it('每一条措辞都能被自己的样例命中——表里不许有从未验证过的正则', () => {
    const dead = CONTEXT_OVERFLOW_PHRASES.filter((phrase) => !phrase.pattern.test(phrase.sample));

    expect(dead).toEqual([]);
    expect(CONTEXT_OVERFLOW_PHRASES.every((phrase) => phrase.seenAt.trim() !== '')).toBe(true);
  });

  it('端点实测的超限原文被认出来，且不是靠状态码或错误码——那两样区分不出来', () => {
    const overflow = errors.cases.find((item) => item.case === 'context-overflow');
    const notFound = errors.cases.find((item) => item.case === 'model-not-found');

    expect(isContextOverflowMessage(overflow?.body.error.message ?? '')).toBe(true);
    // 同一个端点、同一个状态码、同一个 code，只有文案不同：这就是措辞表存在的全部理由。
    expect(overflow?.status).toBe(notFound?.status);
    expect(isContextOverflowMessage(notFound?.body.error.message ?? '')).toBe(false);
  });

  it('实测原文经分级后落在 context-overflow：漏一条措辞就等于放弃一次本可续跑的运行', () => {
    for (const item of errors.cases) {
      const failure = classifyFailure(
        new ModelError('ENDPOINT_HTTP', item.body.error.message, { status: item.status }),
      );

      expect(failure.category).toBe(item.expectedCategory);
    }
  });

  it('普通的参数错误不得被误判成超限——那会让它被反复裁剪历史后重发', () => {
    expect(isContextOverflowMessage('messages: field required')).toBe(false);
    expect(isContextOverflowMessage('invalid max_tokens')).toBe(false);
  });
});

/**
 * ── 「端点回显凭证时先脱敏」那一组去哪了 ────────────────────────────────
 *
 * 它**没有被删掉，而是搬到了新的传输层上**：`test/model/openai/transport.test.ts`
 * 的「端点回显凭证时，传输层必须先脱敏（两条构造错误路径都要）」。逐条对应：
 *
 *  - 「消息里不含 key 的任何片段，但留下痕迹」→ 同名用例，断言一字不改；
 *  - 「结构化字段一个不动」→ 同名用例，且**多断了两项**（端点自己的码与类型）；
 *  - 「脱敏后的正文仍是可解析的 JSON」→ 换成「原始响应体不被留在错误对象上」，
 *    理由见那里：SDK 的错误消息是 `<状态码> <原文>` 而不是整个 JSON 正文，
 *    而它的错误对象上还挂着**未脱敏的响应体**——那才是这条用例真正该守的东西。
 *  - 新增「连接失败这条路同样脱敏」：构造错误有两条路径，从前只测了一条。
 *
 * 搬家的原因是那三条测的是**已经不再发货的那个自写 HTTP 客户端**：
 * 留在这里只会让人以为脱敏还在那条路上生效。
 */

describe('用量补零如实记账（tasks 7.2b）', () => {
  it('缺项照样跑得下去，但补了哪几项要如实回报', () => {
    // 从前这里是「未声明就抛错」。抛错拦不住任何错账，只会让配好端点的第一句话
    // 死在记账上；能拦住错账的是下面这份 `filled` 清单，它一项都不许漏。
    const normalized = normalizeTransportUsage({ raw: { inputTokens: 10, outputTokens: 2 } });

    expect(normalized.usage.cacheReadTokens).toBe(0);
    expect(normalized.usage.cacheWriteTokens).toBe(0);
    expect(normalized.filled).toEqual(['cacheReadTokens', 'cacheWriteTokens']);
  });

  it('端点真的给了值就不算补零——「不支持缓存」与「没命中缓存」由此可分', () => {
    const normalized = normalizeTransportUsage({
      raw: { inputTokens: 10, outputTokens: 2, cacheReadTokens: 0, cacheWriteTokens: 0 },
    });

    expect(normalized.usage.cacheReadTokens).toBe(0);
    // 同样是 0，这一份不在 filled 里：它是端点亲口说的，不是我们填的。
    expect(normalized.filled).toEqual([]);
  });

  it('宽容只针对「没给」：给了个负数或小数照旧报错，不许被抹成 0', () => {
    // 「没给」是端点的能力问题，「给错」是端点在乱报数——后者被补零抹平，
    // 等于让一个正在报废数的端点看起来一切正常。
    expect(() =>
      normalizeTransportUsage({
        raw: { inputTokens: 10, outputTokens: 2, cacheReadTokens: -1, cacheWriteTokens: 0 },
      }),
    ).toThrowError(/cacheReadTokens/);
    expect(() =>
      normalizeTransportUsage({
        raw: { inputTokens: 1.5, outputTokens: 2, cacheReadTokens: 0, cacheWriteTokens: 0 },
      }),
    ).toThrowError(/inputTokens/);
  });
});

import { describe, expect, it } from 'vitest';

import { createChunkTranslator, translateChunks } from '@/model/openai/chunks';
import { isModelError, type ModelStreamChunk } from '@/model/types';
import { createFillNoticeGate, createOnceNoticeGate } from '@/model/usage';

import { chunkOf, usageChunkOf, wireUsage } from './support';

/**
 * **五处形状差异，每处一组用例**（design D3）。
 *
 * 这一层是纯函数：喂端点分块，看归一后的分块。刻意不经网络也不经 SDK——
 * 差异本身与传输无关，混在一起会让「端点形态变了」与「网络出问题了」两种失败
 * 长得一模一样。
 */
function typesOf(chunks: readonly ModelStreamChunk[]): readonly string[] {
  return chunks.map((chunk) => chunk.type);
}

function collect(raws: readonly unknown[]): readonly ModelStreamChunk[] {
  return [...translateChunks(raws, {})];
}

describe('差异一：工具调用是数组，调用标识只在首片出现', () => {
  const fragments: readonly unknown[] = [
    chunkOf({ role: 'assistant', content: '' }),
    // 首片：带 id 与名字，入参是空串。
    chunkOf({
      tool_calls: [
        {
          index: 0,
          id: 'call_topos_1',
          type: 'function',
          function: { name: 'Read', arguments: '' },
        },
      ],
    }),
    // 后续分片**只带序号**，一个字节的标识都没有。
    chunkOf({ tool_calls: [{ index: 0, function: { arguments: '{"path":' } }] }),
    chunkOf({ tool_calls: [{ index: 0, function: { arguments: '"notes.md"}' } }] }),
    chunkOf({}, { finishReason: 'tool_calls' }),
    usageChunkOf(wireUsage({ cached: 0, cacheWrite: 0 })),
  ];

  it('后续分片靠序号找回调用标识，入参逐片拼回同一个调用', () => {
    const chunks = collect(fragments);

    expect(chunks.filter((chunk) => chunk.type === 'tool_call_start')).toEqual([
      { type: 'tool_call_start', callId: 'call_topos_1', name: 'Read' },
    ]);
    expect(
      chunks
        .filter((chunk) => chunk.type === 'tool_call_input_delta')
        .map((chunk) => chunk as { callId: string; partialJson: string }),
    ).toEqual([
      { type: 'tool_call_input_delta', callId: 'call_topos_1', partialJson: '{"path":' },
      { type: 'tool_call_input_delta', callId: 'call_topos_1', partialJson: '"notes.md"}' },
    ]);
    // 闭合分块端点根本不发，必须由传输层在流尾补上，否则客户端会判「未闭合」。
    expect(chunks.filter((chunk) => chunk.type === 'tool_call_end')).toEqual([
      { type: 'tool_call_end', callId: 'call_topos_1' },
    ]);
  });

  it('两个并行调用各自按序号归位，入参不会串到另一个调用上', () => {
    const chunks = collect([
      chunkOf({
        tool_calls: [
          { index: 0, id: 'call_a', type: 'function', function: { name: 'Read', arguments: '' } },
          { index: 1, id: 'call_b', type: 'function', function: { name: 'Write', arguments: '' } },
        ],
      }),
      chunkOf({ tool_calls: [{ index: 1, function: { arguments: '{"b":1}' } }] }),
      chunkOf({ tool_calls: [{ index: 0, function: { arguments: '{"a":2}' } }] }),
      chunkOf({}, { finishReason: 'tool_calls' }),
      usageChunkOf(wireUsage({ cached: 0, cacheWrite: 0 })),
    ]);

    expect(
      chunks
        .filter((chunk) => chunk.type === 'tool_call_input_delta')
        .map((chunk) => (chunk as { callId: string; partialJson: string }).callId),
    ).toEqual(['call_b', 'call_a']);
    expect(
      chunks
        .filter((chunk) => chunk.type === 'tool_call_end')
        .map((chunk) => (chunk as { callId: string }).callId),
    ).toEqual(['call_a', 'call_b']);
  });

  it('端点一个标识都不给时自行编号而不是丢掉调用——丢掉等于模型的请求凭空消失', () => {
    const chunks = collect([
      chunkOf({ tool_calls: [{ index: 0, function: { name: 'Read', arguments: '{}' } }] }),
      chunkOf({}, { finishReason: 'tool_calls' }),
      usageChunkOf(wireUsage({ cached: 0, cacheWrite: 0 })),
    ]);
    const start = chunks.find((chunk) => chunk.type === 'tool_call_start') as {
      callId: string;
      name: string;
    };

    expect(start.name).toBe('Read');
    expect(start.callId).not.toBe('');
    // 编出来的标识必须与入参增量、闭合分块指向同一个调用。
    expect(
      chunks
        .filter((chunk) => chunk.type !== 'message_start' && 'callId' in chunk)
        .every((chunk) => (chunk as { callId: string }).callId === start.callId),
    ).toBe(true);
  });

  it('名字晚于入参到达时，先到的那几片入参不许被丢掉', () => {
    // 「已开始」为假就丢入参，等于名字一晚到，拼出来的 JSON 就从中间开始，必然解析失败。
    const chunks = collect([
      chunkOf({ tool_calls: [{ index: 0, id: 'call_late', function: { arguments: '{"path"' } }] }),
      chunkOf({ tool_calls: [{ index: 0, function: { name: 'Read', arguments: ':"a.ts"}' } }] }),
      chunkOf({}, { finishReason: 'tool_calls' }),
      usageChunkOf(wireUsage({ cached: 0, cacheWrite: 0 })),
    ]);

    expect(chunks.filter((chunk) => chunk.type === 'tool_call_start')).toEqual([
      { type: 'tool_call_start', callId: 'call_late', name: 'Read' },
    ]);
    // 攒下的那一片在起始分块之后原样补发，顺序即到达顺序——拼起来才是完整入参。
    expect(chunks.filter((chunk) => chunk.type === 'tool_call_input_delta')).toEqual([
      { type: 'tool_call_input_delta', callId: 'call_late', partialJson: '{"path"' },
      { type: 'tool_call_input_delta', callId: 'call_late', partialJson: ':"a.ts"}' },
    ]);
  });

  it('分片始终不带名称时调用照样交出去，名字留空——静默丢弃比报错更危险', () => {
    // 丢掉它，模型以为自己调了、用户以为它没调过，两边都不会去查。
    // 交出去之后由循环按「调用不合法」回灌（见 test/loop/answered-but-unfinished.test.ts）。
    const chunks = collect([
      chunkOf({ tool_calls: [{ index: 0, id: 'call_x', function: { arguments: '{"q":1}' } }] }),
      chunkOf({}, { finishReason: 'tool_calls' }),
      usageChunkOf(wireUsage({ cached: 0, cacheWrite: 0 })),
    ]);

    expect(chunks.filter((chunk) => chunk.type === 'tool_call_start')).toEqual([
      { type: 'tool_call_start', callId: 'call_x', name: '' },
    ]);
    // 入参照样交出去：名字没有不等于入参没有。
    expect(chunks.filter((chunk) => chunk.type === 'tool_call_input_delta')).toEqual([
      { type: 'tool_call_input_delta', callId: 'call_x', partialJson: '{"q":1}' },
    ]);
    expect(chunks.filter((chunk) => chunk.type === 'tool_call_end')).toEqual([
      { type: 'tool_call_end', callId: 'call_x' },
    ]);
    // 这次调用确实交出来了，因此终止原因照旧是「要调工具」，不必折成未知。
    expect(chunks.find((chunk) => chunk.type === 'stop')).toEqual({
      type: 'stop',
      reason: 'tool_use',
    });
  });

  it('连标识带名字都没有的调用同样交得出去，编号与闭合分块对得上', () => {
    const chunks = collect([
      chunkOf({ tool_calls: [{ index: 0, function: { arguments: '{}' } }] }),
      chunkOf({}, { finishReason: 'tool_calls' }),
      usageChunkOf(wireUsage({ cached: 0, cacheWrite: 0 })),
    ]);
    const start = chunks.find((chunk) => chunk.type === 'tool_call_start') as {
      callId: string;
      name: string;
    };

    expect(start.name).toBe('');
    expect(start.callId).not.toBe('');
    expect(
      chunks
        .filter((chunk) => chunk.type !== 'message_start' && 'callId' in chunk)
        .every((chunk) => (chunk as { callId: string }).callId === start.callId),
    ).toBe(true);
  });

  it('名字分片到达（首片只给标识）时也拼得回来', () => {
    const chunks = collect([
      chunkOf({ tool_calls: [{ index: 0, id: 'call_late', type: 'function' }] }),
      chunkOf({ tool_calls: [{ index: 0, function: { name: 'Read' } }] }),
      chunkOf({ tool_calls: [{ index: 0, function: { arguments: '{}' } }] }),
      chunkOf({}, { finishReason: 'tool_calls' }),
      usageChunkOf(wireUsage({ cached: 0, cacheWrite: 0 })),
    ]);

    expect(chunks.filter((chunk) => chunk.type === 'tool_call_start')).toEqual([
      { type: 'tool_call_start', callId: 'call_late', name: 'Read' },
    ]);
  });
});

describe('差异二：推理内容是独立字段，必须归入推理频道', () => {
  it('reasoning_content 走推理频道，正文走答案频道，两者不混', () => {
    const chunks = collect([
      chunkOf({ reasoning_content: '先看看文件' }),
      chunkOf({ content: '好的' }),
      chunkOf({}, { finishReason: 'stop' }),
      usageChunkOf(wireUsage({ cached: 0, cacheWrite: 0 })),
    ]);

    expect(chunks.filter((chunk) => chunk.type === 'reasoning_delta')).toEqual([
      { type: 'reasoning_delta', text: '先看看文件' },
    ]);
    expect(chunks.filter((chunk) => chunk.type === 'text_delta')).toEqual([
      { type: 'text_delta', text: '好的' },
    ]);
  });

  /**
   * 有的网关把同一段推理**同时**填进两个字段。逐个追加会让推理翻倍，而翻倍的推理
   * 会被回放给模型——长任务里模型开始复读，根子在这里。非流式那一路一直只取一个。
   */
  it('两个字段同时出现时只取一个，推理不翻倍', () => {
    const chunks = collect([
      chunkOf({ reasoning_content: '先看看', reasoning: '先看看' }),
      chunkOf({ reasoning_content: '文件', reasoning: '文件' }),
      chunkOf({}, { finishReason: 'stop' }),
      usageChunkOf(wireUsage({ cached: 0, cacheWrite: 0 })),
    ]);

    expect(chunks.filter((chunk) => chunk.type === 'reasoning_delta')).toEqual([
      { type: 'reasoning_delta', text: '先看看' },
      { type: 'reasoning_delta', text: '文件' },
    ]);
  });

  it('另一种字段名 reasoning 同样归入推理频道——各网关叫法不一致', () => {
    const chunks = collect([
      chunkOf({ reasoning: '想一下' }),
      chunkOf({}, { finishReason: 'stop' }),
      usageChunkOf(wireUsage({ cached: 0, cacheWrite: 0 })),
    ]);

    expect(chunks.filter((chunk) => chunk.type === 'reasoning_delta')).toEqual([
      { type: 'reasoning_delta', text: '想一下' },
    ]);
  });

  it('拒答文本仍然交付到答案频道，不因为字段名不同就被吞掉', () => {
    const chunks = collect([
      chunkOf({ refusal: '我不能这么做' }),
      chunkOf({}, { finishReason: 'content_filter' }),
      usageChunkOf(wireUsage({ cached: 0, cacheWrite: 0 })),
    ]);

    expect(chunks.filter((chunk) => chunk.type === 'text_delta')).toEqual([
      { type: 'text_delta', text: '我不能这么做' },
    ]);
  });
});

describe('差异三：finish_reason 到终止原因的映射', () => {
  const stopOf = (finishReason: string, extra: readonly unknown[] = []): unknown =>
    collect([
      ...extra,
      chunkOf({}, { finishReason }),
      usageChunkOf(wireUsage({ cached: 0, cacheWrite: 0 })),
    ]).find((chunk) => chunk.type === 'stop');

  it('stop → 模型主动结束；tool_calls → 工具调用；content_filter → 拒答', () => {
    expect(stopOf('stop')).toEqual({ type: 'stop', reason: 'end_turn' });
    expect(
      stopOf('tool_calls', [
        chunkOf({
          tool_calls: [
            { index: 0, id: 'c1', type: 'function', function: { name: 'Read', arguments: '{}' } },
          ],
        }),
      ]),
    ).toEqual({ type: 'stop', reason: 'tool_use' });
    expect(stopOf('content_filter')).toEqual({ type: 'stop', reason: 'refusal' });
  });

  it('length 落到截断状态——它绝不能混进「模型主动结束」', () => {
    // 截断的输出往往看起来是完整的，混进成功就再也没有第二次机会发现。
    expect(stopOf('length')).toEqual({ type: 'stop', reason: 'max_output_tokens' });
  });

  it('认不出的终止原因记成「未知」并原样留痕——不猜、也不把已答完的调用判成错误', () => {
    // `insufficient_system_resource` 是真实兼容端点会回的值。此前它不发 stop 分块，
    // 客户端随即按「端点没给终止原因」报错——**一次已经答完的调用整轮失败**。
    // 猜成 end_turn 更糟（把可能的截断伪装成完成），因此走第三条路：如实说
    // 「它说了，我不认识」，并把原文一并交出去，排查时才答得出到底收到了什么。
    expect(stopOf('insufficient_system_resource')).toEqual({
      type: 'stop',
      reason: 'unknown',
      rawReason: 'insufficient_system_resource',
    });
  });

  it('端点什么都没说仍是「缺失」，不被伪装成「未知原因」', () => {
    // 空串与没有字段都读不出任何事实，把它们记成"未知原因"是在无中生有：
    // 那会让一条真的被掐断的响应看起来像端点表过态。
    expect(stopOf('')).toBeUndefined();
  });

  it('认不出的终止原因不吞掉同一批的工具调用', () => {
    // 认不出终止原因与"模型请求了工具"是两件独立的事，前者不该让后者消失。
    const chunks = collect([
      chunkOf({
        tool_calls: [
          { index: 0, id: 'c1', type: 'function', function: { name: 'Read', arguments: '{}' } },
        ],
      }),
      chunkOf({}, { finishReason: 'insufficient_system_resource' }),
      usageChunkOf(wireUsage({ cached: 0, cacheWrite: 0 })),
    ]);

    expect(chunks.filter((chunk) => chunk.type === 'tool_call_end')).toEqual([
      { type: 'tool_call_end', callId: 'c1' },
    ]);
    expect(chunks.find((chunk) => chunk.type === 'stop')).toEqual({
      type: 'stop',
      reason: 'unknown',
      rawReason: 'insufficient_system_resource',
    });
  });

  it('端点说 tool_calls 却一片工具调用都没发时折成「未知」并原样留痕', () => {
    // 照字面记成 tool_use，循环会去等一批根本不存在的工具结果，一次已经产出正文的
    // 调用就此判负；留痕留的是端点亲口说的 `tool_calls`，而不是本端词汇 `tool_use`。
    const chunks = collect([
      chunkOf({ content: '我答完了。' }),
      chunkOf({}, { finishReason: 'tool_calls' }),
      usageChunkOf(wireUsage({ cached: 0, cacheWrite: 0 })),
    ]);

    expect(chunks.find((chunk) => chunk.type === 'stop')).toEqual({
      type: 'stop',
      reason: 'unknown',
      rawReason: 'tool_calls',
    });
    // 正文照常交付：它与这次收尾判定毫无关系。
    expect(chunks.filter((chunk) => chunk.type === 'text_delta')).toEqual([
      { type: 'text_delta', text: '我答完了。' },
    ]);
  });

  it('function_call 这条旧写法同样：说了却没发就折成「未知」，原文照留', () => {
    expect(stopOf('function_call')).toEqual({
      type: 'stop',
      reason: 'unknown',
      rawReason: 'function_call',
    });
  });

  it('端点说 stop 却发了工具调用时按工具调用记——否则调用会被静默丢弃', () => {
    const chunks = collect([
      chunkOf({
        tool_calls: [
          { index: 0, id: 'c1', type: 'function', function: { name: 'Read', arguments: '{}' } },
        ],
      }),
      chunkOf({}, { finishReason: 'stop' }),
      usageChunkOf(wireUsage({ cached: 0, cacheWrite: 0 })),
    ]);

    expect(chunks.find((chunk) => chunk.type === 'stop')).toEqual({
      type: 'stop',
      reason: 'tool_use',
    });
  });

  it('长度截断优先于工具调用：截断的入参本来就不该被执行', () => {
    const chunks = collect([
      chunkOf({
        tool_calls: [
          { index: 0, id: 'c1', type: 'function', function: { name: 'Read', arguments: '{"pa' } },
        ],
      }),
      chunkOf({}, { finishReason: 'length' }),
      usageChunkOf(wireUsage({ cached: 0, cacheWrite: 0 })),
    ]);

    expect(chunks.find((chunk) => chunk.type === 'stop')).toEqual({
      type: 'stop',
      reason: 'max_output_tokens',
    });
  });
});

describe('差异五：用量字段的命名、位置与跨事件合并', () => {
  it('四项各在各的位置：输出侧与缓存量不在同一层级，合并后才凑齐', () => {
    const chunks = collect([
      chunkOf({ content: 'ok' }),
      chunkOf({}, { finishReason: 'stop' }),
      usageChunkOf(wireUsage({ prompt: 4088, completion: 37, cached: 3968, cacheWrite: 12 })),
    ]);

    expect(chunks.at(-1)).toEqual({
      type: 'usage',
      usage: {
        // 命中的前缀从输入量里扣掉：两项相加才是端点收到的全部前缀。
        inputTokens: 4088 - 3968,
        outputTokens: 37,
        cacheReadTokens: 3968,
        cacheWriteTokens: 12,
      },
    });
  });

  it('只读先到的那条用量事件会得到零输出量——那看起来像一次免费调用', () => {
    const translator = createChunkTranslator({});
    const observed: number[] = [];
    // 有的端点每条分块都带一份用量，输出量随生成逐步长大。只认第一条就会记成 0。
    for (const raw of [
      usageChunkOf(wireUsage({ prompt: 100, completion: 0, cached: 0, cacheWrite: 0 })),
      chunkOf({ content: 'ok' }),
      chunkOf({}, { finishReason: 'stop' }),
      usageChunkOf(wireUsage({ prompt: 100, completion: 42, cached: 0, cacheWrite: 0 })),
    ]) {
      translator.translate(raw);
      observed.push(0);
    }
    const tail = translator.tail();
    const usage = tail.find((chunk) => chunk.type === 'usage') as {
      usage: { outputTokens: number; inputTokens: number };
    };

    expect(observed).toHaveLength(4);
    expect(usage.usage.outputTokens).toBe(42);
    expect(usage.usage.inputTokens).toBe(100);
  });

  it('后到的事件只覆盖它给了的字段，没给的沿用先到的值', () => {
    const chunks = collect([
      usageChunkOf({
        prompt_tokens: 900,
        prompt_tokens_details: { cached_tokens: 700, cache_write_tokens: 120 },
      }),
      chunkOf({}, { finishReason: 'stop' }),
      usageChunkOf({ completion_tokens: 40 }),
    ]);

    expect((chunks.at(-1) as { usage: unknown }).usage).toEqual({
      inputTokens: 200,
      outputTokens: 40,
      cacheReadTokens: 700,
      cacheWriteTokens: 120,
    });
  });

  it('端点报了哪几项、传输层补了哪几项，如实回报', () => {
    const observed: { filled: readonly string[]; reported: readonly string[] }[] = [];
    const drained = [
      ...translateChunks(
        [
          chunkOf({}, { finishReason: 'stop' }),
          usageChunkOf({ prompt_tokens: 10, completion_tokens: 2 }),
        ],
        {
          noticeGate: createFillNoticeGate(['cacheReadTokens', 'cacheWriteTokens']),
          onUsage: (o) => observed.push(o),
        },
      ),
    ];

    expect(typesOf(drained)).toEqual(['message_start', 'stop', 'usage']);

    expect(observed.at(-1)?.filled).toEqual(['cacheReadTokens', 'cacheWriteTokens']);
    expect(observed.at(-1)?.reported).toEqual(['completion_tokens', 'prompt_tokens']);
  });

  it('缓存两项缺失时补零并挂上提醒，而不是让整条流失败', () => {
    // 从前这里断言的是 `MODEL_USAGE_MISSING`：一个答完了的回复死在记账上。
    // 现在缺项照补，但**两件事都不许省**：filled 如实、宿主收到提醒。
    const observed: { filled: readonly string[] }[] = [];
    const drained = [
      ...translateChunks(
        [
          chunkOf({}, { finishReason: 'stop' }),
          usageChunkOf({ prompt_tokens: 10, completion_tokens: 2 }),
        ],
        { onUsage: (o) => observed.push(o) },
      ),
    ];
    const usageChunk = drained.at(-1) as unknown as {
      usage: Record<string, number>;
      fillNotice?: readonly string[];
    };

    expect(typesOf(drained)).toEqual(['message_start', 'stop', 'usage']);
    expect(usageChunk.usage).toEqual({
      inputTokens: 10,
      outputTokens: 2,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    });
    expect(observed.at(-1)?.filled).toEqual(['cacheReadTokens', 'cacheWriteTokens']);
    expect(usageChunk.fillNotice).toEqual(['cacheReadTokens', 'cacheWriteTokens']);
  });

  it('端点从不回输入量时，输入量补零并进 filled——口径无从谈起，更不是推断', () => {
    const observed: { filled: readonly string[]; cacheScopeInferred?: true }[] = [];
    const chunks = [
      ...translateChunks(
        [chunkOf({}, { finishReason: 'stop' }), usageChunkOf({ completion_tokens: 40 })],
        { onUsage: (o) => observed.push(o) },
      ),
    ];

    expect((chunks.at(-1) as unknown as { usage: Record<string, number> }).usage).toEqual({
      inputTokens: 0,
      outputTokens: 40,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    });
    expect(observed.at(-1)?.filled).toEqual(['inputTokens', 'cacheReadTokens', 'cacheWriteTokens']);
    expect(observed.at(-1)?.cacheScopeInferred).toBeUndefined();
  });

  it('端点乱报数（负数）仍然报错：宽容只针对「没给」，不针对「给错」', () => {
    const thrown = (() => {
      try {
        return [
          ...translateChunks(
            [
              chunkOf({}, { finishReason: 'stop' }),
              usageChunkOf({ prompt_tokens: 10, completion_tokens: -2 }),
            ],
            {},
          ),
        ];
      } catch (error: unknown) {
        return error;
      }
    })();

    expect(isModelError(thrown, 'MODEL_USAGE_MISSING')).toBe(true);
    expect((thrown as Error).message).toContain('outputTokens');
  });

  it('同一个闸门跨流只提醒一次——一句每轮都刷的提醒等于没有提醒', () => {
    const noticeGate = createFillNoticeGate();
    const events = [
      chunkOf({}, { finishReason: 'stop' }),
      usageChunkOf({ prompt_tokens: 10, completion_tokens: 2 }),
    ];
    const noticesOf = (): readonly string[] | undefined =>
      ([...translateChunks(events, { noticeGate })].at(-1) as { fillNotice?: readonly string[] })
        .fillNotice;

    expect(noticesOf()).toEqual(['cacheReadTokens', 'cacheWriteTokens']);
    expect(noticesOf()).toBeUndefined();
    expect(noticesOf()).toBeUndefined();
  });

  it('缓存读取量大于输入量：按唯一不产生负数的口径记账，并如实标记这是推断的', () => {
    // 从前这里断言的是 `MODEL_USAGE_INCONSISTENT`：一次已经答完的调用死在记账上，
    // 而在长稳定前缀下「命中量超过新增部分」是常态，不是边角。
    // 现在照常记账，但**三件事一件都不许省**：不做减法、标出是推断、对宿主说一声。
    const observed: { cacheScopeInferred?: true }[] = [];
    const chunks = [
      ...translateChunks(
        [
          chunkOf({}, { finishReason: 'stop' }),
          usageChunkOf(wireUsage({ prompt: 120, completion: 1, cached: 3968, cacheWrite: 0 })),
        ],
        { onUsage: (o) => observed.push(o) },
      ),
    ];
    const usageChunk = chunks.at(-1) as unknown as {
      usage: Record<string, number>;
      cacheScopeNotice?: true;
    };

    // 减法会得到 -3848。唯一不产生负数的解释是「命中量记在输入量之外」。
    expect(usageChunk.usage).toEqual({
      inputTokens: 120,
      outputTokens: 1,
      cacheReadTokens: 3968,
      cacheWriteTokens: 0,
    });
    expect(observed.at(-1)?.cacheScopeInferred).toBe(true);
    expect(usageChunk.cacheScopeNotice).toBe(true);
  });

  it('数据不矛盾时口径不算推断——推断的标记不许随手挂上，否则它就不再有信息量', () => {
    const observed: { cacheScopeInferred?: true }[] = [];
    const chunks = [
      ...translateChunks(
        [
          chunkOf({}, { finishReason: 'stop' }),
          // 整条前缀全部命中、新增部分为零：两种口径给出的输入量恰好都是 0，
          // 没有可推断的东西，因此**不是**推断。
          usageChunkOf(wireUsage({ prompt: 3968, completion: 1, cached: 3968, cacheWrite: 0 })),
        ],
        { onUsage: (o) => observed.push(o) },
      ),
    ];
    const usageChunk = chunks.at(-1) as unknown as {
      usage: Record<string, number>;
      cacheScopeNotice?: true;
    };

    expect(usageChunk.usage.inputTokens).toBe(0);
    expect(observed.at(-1)?.cacheScopeInferred).toBeUndefined();
    expect(usageChunk.cacheScopeNotice).toBeUndefined();
  });

  it('部署方显式声明过口径时，同一份数据不再被标成推断——声明的与推断的必须分得开', () => {
    const observed: { cacheScopeInferred?: true }[] = [];
    const chunks = [
      ...translateChunks(
        [
          chunkOf({}, { finishReason: 'stop' }),
          usageChunkOf(wireUsage({ prompt: 120, completion: 1, cached: 3968, cacheWrite: 0 })),
        ],
        { cachedTokensIncludedInPrompt: false, onUsage: (o) => observed.push(o) },
      ),
    ];
    const usageChunk = chunks.at(-1) as unknown as {
      usage: Record<string, number>;
      cacheScopeNotice?: true;
    };

    // 记账结果与上一条一模一样，但来源不同：一个是人说的，一个是我们推的。
    expect(usageChunk.usage.inputTokens).toBe(120);
    expect(observed.at(-1)?.cacheScopeInferred).toBeUndefined();
    expect(usageChunk.cacheScopeNotice).toBeUndefined();
  });

  it('同一个闸门跨流只说一次「口径是推断的」——每轮都刷的提醒等于没有提醒', () => {
    const cacheScopeGate = createOnceNoticeGate();
    const events = [
      chunkOf({}, { finishReason: 'stop' }),
      usageChunkOf(wireUsage({ prompt: 120, completion: 1, cached: 3968, cacheWrite: 0 })),
    ];
    const noticedOf = (): true | undefined =>
      ([...translateChunks(events, { cacheScopeGate })].at(-1) as { cacheScopeNotice?: true })
        .cacheScopeNotice;

    expect(noticedOf()).toBe(true);
    expect(noticedOf()).toBeUndefined();
    expect(noticedOf()).toBeUndefined();
  });

  it('声明该端点把缓存量记在输入量之外时，不再做减法', () => {
    const chunks = [
      ...translateChunks(
        [
          chunkOf({}, { finishReason: 'stop' }),
          usageChunkOf(wireUsage({ prompt: 120, completion: 1, cached: 3968, cacheWrite: 0 })),
        ],
        { cachedTokensIncludedInPrompt: false },
      ),
    ];

    expect((chunks.at(-1) as { usage: { inputTokens: number } }).usage.inputTokens).toBe(120);
  });
});

describe('归一后的分块序列本身', () => {
  it('第一条分块就给出消息标识，宿主据它把增量挂在同一条消息上', () => {
    const chunks = collect([
      chunkOf({ content: 'a' }, { id: 'chatcmpl-x' }),
      chunkOf({}, { finishReason: 'stop' }),
      usageChunkOf(wireUsage({ cached: 0, cacheWrite: 0 })),
    ]);

    expect(chunks[0]).toEqual({ type: 'message_start', messageId: 'chatcmpl-x' });
    expect(typesOf(chunks)).toEqual(['message_start', 'text_delta', 'stop', 'usage']);
  });

  it('空内容增量不产生分块——首块的 role 占位会把宿主的增量计数搅浑', () => {
    const chunks = collect([
      chunkOf({ role: 'assistant', content: '' }),
      chunkOf({}, { finishReason: 'stop' }),
      usageChunkOf(wireUsage({ cached: 0, cacheWrite: 0 })),
    ]);

    expect(typesOf(chunks)).toEqual(['message_start', 'stop', 'usage']);
  });

  it('没有消息标识、没有 choices 的分块也接得住——不是每个端点都发全', () => {
    const chunks = collect([
      { object: 'chat.completion.chunk' },
      chunkOf({}, { finishReason: 'stop' }),
      usageChunkOf(wireUsage({ cached: 0, cacheWrite: 0 })),
    ]);

    expect(chunks[0]).toEqual({ type: 'message_start' });
    expect(typesOf(chunks)).toEqual(['message_start', 'stop', 'usage']);
  });

  it('工具调用分片连序号都不给时按第 0 个算——总比丢掉这次调用强', () => {
    const chunks = collect([
      chunkOf({ tool_calls: [{ id: 'call_x', function: { name: 'Read', arguments: '{}' } }] }),
      chunkOf({}, { finishReason: 'tool_calls' }),
      usageChunkOf(wireUsage({ cached: 0, cacheWrite: 0 })),
    ]);

    expect(chunks.filter((chunk) => chunk.type === 'tool_call_start')).toEqual([
      { type: 'tool_call_start', callId: 'call_x', name: 'Read' },
    ]);
  });

  it('认不出的分块被忽略而不是让整条流失败（前向兼容）', () => {
    const chunks = collect([
      { object: 'chat.completion.chunk', id: 'x', choices: [{ index: 0, delta: { audio: {} } }] },
      chunkOf({}, { finishReason: 'stop' }),
      usageChunkOf(wireUsage({ cached: 0, cacheWrite: 0 })),
    ]);

    expect(typesOf(chunks)).toEqual(['message_start', 'stop', 'usage']);
  });
});

/**
 * **`arguments` 给的是对象而不是字符串**。协议说它是字符串，但有的兼容端点直接给对象。
 * 此前按"不是字符串就当空"处理，整份入参被静默丢掉，工具报"缺少必填参数"，
 * 模型以为自己漏了什么，反复重发一份同样会被丢掉的入参。
 */
describe('入参是对象时照样交出去', () => {
  it('序列化成 JSON 原文，而不是丢掉', () => {
    const chunks = collect([
      chunkOf({
        tool_calls: [
          {
            index: 0,
            id: 'call_obj',
            type: 'function',
            function: { name: 'ask_user', arguments: { prompt: ['选哪个？'] } },
          },
        ],
      }),
      chunkOf({}, { finishReason: 'tool_calls' }),
      usageChunkOf(wireUsage({ cached: 0, cacheWrite: 0 })),
    ]);

    expect(chunks.filter((chunk) => chunk.type === 'tool_call_input_delta')).toEqual([
      { type: 'tool_call_input_delta', callId: 'call_obj', partialJson: '{"prompt":["选哪个？"]}' },
    ]);
  });
});

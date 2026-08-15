import { describe, expect, it } from 'vitest';

import { resolveRunStop } from '@/model/result';
import { createDeliveryTracker, readModelStream } from '@/model/stream';
import { isModelError, type ModelStreamChunk } from '@/model/types';
import { isSuccessfulRun } from '@/protocol/events';

import { collectEvents, usage } from './support';

async function* streamOf(
  chunks: readonly ModelStreamChunk[],
  tail?: unknown,
): AsyncIterable<ModelStreamChunk> {
  for (const chunk of chunks) {
    yield chunk;
  }
  if (tail !== undefined) {
    throw tail;
  }
}

const DONE: readonly ModelStreamChunk[] = [
  { type: 'stop', reason: 'end_turn' },
  { type: 'usage', usage: usage() },
];

describe('model/stream 分块解析', () => {
  it('文本增量逐块交付：宿主在回复完成之前就收到多次增量', async () => {
    const collector = collectEvents();

    const result = await readModelStream(
      streamOf([
        { type: 'message_start', messageId: 'm1' },
        { type: 'text_delta', text: '先' },
        { type: 'text_delta', text: '读文件' },
        { type: 'text_delta', text: '，再改。' },
        ...DONE,
      ]),
      { events: collector.sink },
    );

    expect(collector.deltaCount('answer')).toBe(3);
    expect(collector.deliveredText('answer')).toBe('先读文件，再改。');
    expect(result.text).toBe('先读文件，再改。');
    expect(collector.events[0]).toEqual({
      type: 'message.delta',
      channel: 'answer',
      text: '先',
      messageId: 'm1',
    });
  });

  it('思考增量走 reasoning 通道，与正式回答分开', async () => {
    const collector = collectEvents();

    const result = await readModelStream(
      streamOf([
        { type: 'reasoning_delta', text: '用户想改超时' },
        { type: 'text_delta', text: '好的' },
        ...DONE,
      ]),
      { events: collector.sink },
    );

    expect(collector.deliveredText('reasoning')).toBe('用户想改超时');
    expect(collector.deliveredText('answer')).toBe('好的');
    expect(result.reasoning).toBe('用户想改超时');
    expect(result.text).toBe('好的');
  });

  it('工具调用：分片的入参 JSON 被拼回结构化对象', async () => {
    const result = await readModelStream(
      streamOf([
        { type: 'tool_call_start', callId: 'c1', name: 'read_file' },
        { type: 'tool_call_input_delta', callId: 'c1', partialJson: '{"path":"a' },
        { type: 'tool_call_input_delta', callId: 'c1', partialJson: '.json"}' },
        { type: 'tool_call_end', callId: 'c1' },
        { type: 'stop', reason: 'tool_use' },
        { type: 'usage', usage: usage() },
      ]),
    );

    expect(result.toolCalls).toEqual([
      { callId: 'c1', name: 'read_file', input: { path: 'a.json' } },
    ]);
    expect(result.stopReason).toBe('tool_use');
  });

  it('无入参的工具调用不伪造空对象', async () => {
    const result = await readModelStream(
      streamOf([
        { type: 'tool_call_start', callId: 'c1', name: 'list_todo' },
        { type: 'tool_call_end', callId: 'c1' },
        { type: 'stop', reason: 'tool_use' },
        { type: 'usage', usage: usage() },
      ]),
    );

    expect(result.toolCalls).toEqual([{ callId: 'c1', name: 'list_todo' }]);
  });

  it('用量四项与终止原因原样回传', async () => {
    const result = await readModelStream(
      streamOf([
        { type: 'text_delta', text: 'ok' },
        { type: 'stop', reason: 'end_turn' },
        {
          type: 'usage',
          usage: {
            inputTokens: 1200,
            outputTokens: 34,
            cacheReadTokens: 900,
            cacheWriteTokens: 300,
          },
        },
      ]),
    );

    expect(result.usage).toEqual({
      inputTokens: 1200,
      outputTokens: 34,
      cacheReadTokens: 900,
      cacheWriteTokens: 300,
    });
    expect(result.stopReason).toBe('end_turn');
  });

  it('用量整体缺失时报错，不静默置零', async () => {
    const error = await readModelStream(streamOf([{ type: 'stop', reason: 'end_turn' }])).catch(
      (thrown: unknown) => thrown,
    );

    expect(isModelError(error, 'MODEL_USAGE_MISSING')).toBe(true);
  });

  it('用量缺其中一项同样报错——三项对齐一项归零是最难查的成本漂移', async () => {
    const error = await readModelStream(
      streamOf([
        { type: 'stop', reason: 'end_turn' },
        {
          type: 'usage',
          usage: { inputTokens: 10, outputTokens: 2, cacheReadTokens: 5 } as never,
        },
      ]),
    ).catch((thrown: unknown) => thrown);

    expect(isModelError(error, 'MODEL_USAGE_MISSING')).toBe(true);
  });

  it('终止原因缺失时报错，不猜成"模型主动结束"', async () => {
    const error = await readModelStream(
      streamOf([
        { type: 'text_delta', text: 'ok' },
        { type: 'usage', usage: usage() },
      ]),
    ).catch((thrown: unknown) => thrown);

    expect(isModelError(error, 'MODEL_STOP_REASON_MISSING')).toBe(true);
  });

  it('工具入参不是合法 JSON 时不交半截字符串给工具，也不因此打挂整条流', async () => {
    const result = await readModelStream(
      streamOf([
        { type: 'tool_call_start', callId: 'c1', name: 'read_file' },
        { type: 'tool_call_input_delta', callId: 'c1', partialJson: '{"path":' },
        { type: 'tool_call_end', callId: 'c1' },
        { type: 'stop', reason: 'tool_use' },
        { type: 'usage', usage: usage() },
      ]),
    );

    // `input` 必须缺省：一个解析不出来的入参没有任何合法取值，
    // 补个空对象会让下游以为模型真的传了 `{}`，那才是"半截入参交给工具"。
    expect(result.toolCalls).toEqual([
      { callId: 'c1', name: 'read_file', malformedInput: '{"path":' },
    ]);
    expect('input' in (result.toolCalls[0] ?? {})).toBe(false);
    // 整条流照常收尾：残缺入参是模型的一次口误，不是运行该终止的理由。
    // 这次调用之后由循环把「入参不是合法 JSON」当作工具结果回灌（见 test/loop/triage.test.ts）。
    expect(result.stopReason).toBe('tool_use');
  });

  it('同一批里合法的入参照常解析，不被残缺的那一个带下水', async () => {
    const result = await readModelStream(
      streamOf([
        { type: 'tool_call_start', callId: 'c1', name: 'read_file' },
        { type: 'tool_call_input_delta', callId: 'c1', partialJson: '{"path":' },
        { type: 'tool_call_end', callId: 'c1' },
        { type: 'tool_call_start', callId: 'c2', name: 'read_file' },
        { type: 'tool_call_input_delta', callId: 'c2', partialJson: '{"path":"a.ts"}' },
        { type: 'tool_call_end', callId: 'c2' },
        { type: 'stop', reason: 'tool_use' },
        { type: 'usage', usage: usage() },
      ]),
    );

    expect(result.toolCalls).toEqual([
      { callId: 'c1', name: 'read_file', malformedInput: '{"path":' },
      { callId: 'c2', name: 'read_file', input: { path: 'a.ts' } },
    ]);
  });

  it('工具调用未闭合就结束——流不完整，报错而非交出半个调用', async () => {
    const error = await readModelStream(
      streamOf([
        { type: 'tool_call_start', callId: 'c1', name: 'read_file' },
        { type: 'stop', reason: 'tool_use' },
        { type: 'usage', usage: usage() },
      ]),
    ).catch((thrown: unknown) => thrown);

    expect(isModelError(error, 'MODEL_MALFORMED_STREAM')).toBe(true);
  });

  it('终止原因是 tool_use 却一个工具调用都没有——收尾无从解释，记「未知」并留痕，正文照收', async () => {
    const result = await readModelStream(
      streamOf([
        { type: 'text_delta', text: '好' },
        { type: 'stop', reason: 'tool_use' },
        { type: 'usage', usage: usage() },
      ]),
    );

    // 此前这里抛 MODEL_MALFORMED_STREAM，于是一次**已经产出正文**的调用整轮失败。
    // 判 tool_use 会让循环去等一批不存在的工具结果；判 end_turn 是把「模型本想调工具」
    // 伪装成完成。只有折成 unknown 才既不丢正文也不谎报完成。
    expect(result.stopReason).toBe('unknown');
    // 留痕不许是空的：没有它，事后除了重跑一遍别无排查手段。此处传输层没带原文，
    // 退到本端词汇 `tool_use`——它至少说得出「收到的那个值声称有工具调用」。
    expect(result.rawStopReason).toBe('tool_use');
    expect(result.text).toBe('好');
    expect(result.toolCalls).toEqual([]);
    // 终态是「终止原因未知」，**不是成功**：判成功会让一次半截运行被当作通过。
    const stop = resolveRunStop({ stopReason: result.stopReason, turnsUsed: 1, maxTurns: 10 });
    expect(stop).toEqual({ status: 'unknown_stop', reason: 'unknown' });
    expect(isSuccessfulRun(stop.status)).toBe(false);
  });

  it('传输层带了原文时留痕用端点亲口说的那个值，不被本端词汇覆盖', async () => {
    const result = await readModelStream(
      streamOf([
        { type: 'text_delta', text: '答完了' },
        // 端点说的是 `tool_calls`（线上词汇），而 `tool_use` 是本端的翻译。
        // 排查时要回答的是「到底收到了什么」，因此留痕必须是前者。
        { type: 'stop', reason: 'tool_use', rawReason: 'tool_calls' },
        { type: 'usage', usage: usage() },
      ]),
    );

    expect(result.stopReason).toBe('unknown');
    expect(result.rawStopReason).toBe('tool_calls');
    expect(result.text).toBe('答完了');
  });

  it('真有工具调用时终止原因原样是 tool_use——这次修复没有把判定整体放松', async () => {
    const result = await readModelStream(
      streamOf([
        { type: 'tool_call_start', callId: 'c1', name: 'read_file' },
        { type: 'tool_call_end', callId: 'c1' },
        { type: 'stop', reason: 'tool_use' },
        { type: 'usage', usage: usage() },
      ]),
    );

    expect(result.stopReason).toBe('tool_use');
    expect(result.rawStopReason).toBeUndefined();
  });

  it('入参增量指向未开始的调用标识——报错而非凭空建一个调用', async () => {
    const error = await readModelStream(
      streamOf([
        { type: 'tool_call_input_delta', callId: 'ghost', partialJson: '{}' },
        { type: 'stop', reason: 'end_turn' },
        { type: 'usage', usage: usage() },
      ]),
    ).catch((thrown: unknown) => thrown);

    expect(isModelError(error, 'MODEL_MALFORMED_STREAM')).toBe(true);
  });

  it('未知分块类型被忽略，不使整个流失败（前向兼容）', async () => {
    const collector = collectEvents();

    const result = await readModelStream(
      streamOf([
        { type: 'unknown', raw: { type: 'citation_delta', text: '[1]' } },
        { type: 'text_delta', text: 'ok' },
        ...DONE,
      ]),
      { events: collector.sink },
    );

    expect(result.text).toBe('ok');
    expect(collector.deltaCount('answer')).toBe(1);
  });

  it('流中途抛错时原样向上传播，由分级表决定后续', async () => {
    const boom = new Error('socket hang up');
    const error = await readModelStream(streamOf([{ type: 'text_delta', text: '半' }], boom)).catch(
      (thrown: unknown) => thrown,
    );

    expect(error).toBe(boom);
  });

  it('交付水位跨尝试保留：重放同样的前缀不会二次交付', async () => {
    const collector = collectEvents();
    const tracker = createDeliveryTracker();

    await readModelStream(streamOf([{ type: 'text_delta', text: '你好' }], new Error('断了')), {
      events: collector.sink,
      delivery: tracker,
    }).catch(() => undefined);

    const result = await readModelStream(
      streamOf([
        { type: 'text_delta', text: '你好' },
        { type: 'text_delta', text: '，世界' },
        ...DONE,
      ]),
      { events: collector.sink, delivery: tracker },
    );

    expect(collector.deliveredText('answer')).toBe('你好，世界');
    expect(result.text).toBe('你好，世界');
    expect(tracker.diverged).toBe(false);
  });

  it('闭合一个从未开始的工具调用——分块序列不完整，报错', async () => {
    const error = await readModelStream(
      streamOf([
        { type: 'tool_call_end', callId: 'ghost' },
        { type: 'stop', reason: 'end_turn' },
        { type: 'usage', usage: usage() },
      ]),
    ).catch((thrown: unknown) => thrown);

    expect(isModelError(error, 'MODEL_MALFORMED_STREAM')).toBe(true);
  });

  it('重放出更短的内容时一个字都不再交付——发出去的收不回来，宁可停在原处', async () => {
    const collector = collectEvents();
    const tracker = createDeliveryTracker();

    await readModelStream(
      streamOf([{ type: 'text_delta', text: '你好，世界' }], new Error('断了')),
      { events: collector.sink, delivery: tracker },
    ).catch(() => undefined);

    await readModelStream(streamOf([{ type: 'text_delta', text: '再见' }, ...DONE]), {
      events: collector.sink,
      delivery: tracker,
    });

    expect(collector.deliveredText('answer')).toBe('你好，世界');
    expect(tracker.deliveredLength('answer')).toBe(5);
    expect(tracker.diverged).toBe(true);
  });

  it('重放内容与已交付的不一致时标记分叉，且仍不重复交付已发出的长度', async () => {
    const collector = collectEvents();
    const tracker = createDeliveryTracker();

    await readModelStream(streamOf([{ type: 'text_delta', text: '你好' }], new Error('断了')), {
      events: collector.sink,
      delivery: tracker,
    }).catch(() => undefined);

    await readModelStream(streamOf([{ type: 'text_delta', text: '您好呀' }, ...DONE]), {
      events: collector.sink,
      delivery: tracker,
    });

    expect(tracker.diverged).toBe(true);
    expect(collector.deliveredText('answer')).toBe('你好呀');
  });
});

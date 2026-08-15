import { describe, expect, it } from 'vitest';

import { createCacheAssembler } from '@/model/cache';
import { MODEL_TELEMETRY_KEYS, createModelClient } from '@/model/client';
import { ModelError, isModelError, type ModelStreamChunk } from '@/model/types';
import { emptyUsage } from '@/protocol/events';
import type { SessionEvent } from '@/session/types';

import {
  collectEvents,
  collectTelemetry,
  createFakeTransport,
  messagesOf,
  usage,
  type ScriptedAttempt,
} from './support';

const HISTORY: readonly SessionEvent[] = [
  { type: 'system.prompt', text: '你是 Topos。' },
  { type: 'user.message', text: '把超时改成 30s' },
  { type: 'assistant.message', text: '好的' },
  { type: 'user.message', text: '再跑一遍测试' },
];

function requestOf(events: readonly SessionEvent[] = HISTORY) {
  return { model: 'topos-test-model', messages: messagesOf(events) };
}

function textChunks(pieces: readonly string[], extra: Partial<ScriptedAttempt> = {}) {
  const chunks: ModelStreamChunk[] = [
    { type: 'message_start', messageId: 'm1' },
    ...pieces.map((text): ModelStreamChunk => ({ type: 'text_delta', text })),
    { type: 'stop', reason: 'end_turn' },
    { type: 'usage', usage: usage() },
  ];
  return { chunks, ...extra };
}

function rateLimited(): Error {
  return Object.assign(new Error('限流'), { status: 429 });
}

describe('model/client 流式是默认', () => {
  it('默认发起流式请求，宿主在回复完成之前就收到增量', async () => {
    const collector = collectEvents();
    const snapshots: number[] = [];
    const transport = createFakeTransport({
      attempts: [
        textChunks(['先读', '文件'], { observe: () => snapshots.push(collector.events.length) }),
      ],
    });
    const client = createModelClient({ transport, events: collector.sink });

    const outcome = await client.call(requestOf());

    expect(transport.requests[0]?.stream).toBe(true);
    expect(outcome.streamed).toBe(true);
    expect(snapshots.slice(0, 2)).toEqual([0, 1]);
    expect(collector.deliveredText('answer')).toBe('先读文件');
    expect(outcome.result.text).toBe('先读文件');
  });

  it('端点拒绝流式时降级为非流式，且降级事实写入遥测', async () => {
    const telemetry = collectTelemetry();
    const transport = createFakeTransport({
      attempts: [
        { throws: new ModelError('MODEL_STREAMING_UNSUPPORTED', '本端点不支持流式响应') },
        {
          response: {
            text: '好的',
            stopReason: 'end_turn',
            usage: usage(),
          },
        },
      ],
    });
    const client = createModelClient({ transport, telemetry: telemetry.sink });

    const outcome = await client.call(requestOf());

    expect(transport.requests.map((request) => request.stream)).toEqual([true, false]);
    expect(outcome.streamed).toBe(false);
    expect(outcome.result.text).toBe('好的');
    expect(telemetry.last()['topos.model.stream_degraded']).toBe(1);
    expect(telemetry.last()['topos.model.streamed']).toBe(0);
  });

  it('端点根本没有流式接口时直接走非流式，同样记为降级', async () => {
    const telemetry = collectTelemetry();
    const transport = createFakeTransport({
      streaming: false,
      attempts: [{ response: { text: '好的', stopReason: 'end_turn', usage: usage() } }],
    });

    const outcome = await createModelClient({ transport, telemetry: telemetry.sink }).call(
      requestOf(),
    );

    expect(transport.requests.map((request) => request.stream)).toEqual([false]);
    expect(outcome.attempts).toBe(1);
    expect(telemetry.last()['topos.model.stream_degraded']).toBe(1);
  });

  it('降级事实同时如实回报给调用方——日志那一半要由循环层写，客户端不认识会话', async () => {
    const transport = createFakeTransport({
      attempts: [
        { throws: new ModelError('MODEL_STREAMING_UNSUPPORTED', '本端点不支持流式响应') },
        { response: { text: '好的', stopReason: 'end_turn', usage: usage() } },
      ],
    });

    const outcome = await createModelClient({ transport }).call(requestOf());

    expect(outcome.degradations.map((item) => item.kind)).toEqual(['streaming']);
    // 触发码要一路带到留痕里，否则"为什么降级"只能靠猜。
    expect(outcome.degradations[0]?.code).toBe('MODEL_STREAMING_UNSUPPORTED');
  });

  it('端点没有流式接口时也算降级，但没有触发码——它压根没试过', async () => {
    const transport = createFakeTransport({
      streaming: false,
      attempts: [{ response: { text: '好的', stopReason: 'end_turn', usage: usage() } }],
    });

    const outcome = await createModelClient({ transport }).call(requestOf());

    expect(outcome.degradations.map((item) => item.kind)).toEqual(['streaming']);
    expect(outcome.degradations[0]?.code).toBeUndefined();
  });

  it('一次都没降级时降级清单是空的，不会凭空多出一条痕迹', async () => {
    const transport = createFakeTransport({ attempts: [textChunks(['ok'])] });

    expect((await createModelClient({ transport }).call(requestOf())).degradations).toEqual([]);
  });

  it('两条路都不通时报错，而不是返回一个空回复', async () => {
    const transport = createFakeTransport({ attempts: [], streaming: false, nonStreaming: false });

    const thrown = await createModelClient({ transport })
      .call(requestOf())
      .catch((error: unknown) => error);

    expect(isModelError(thrown, 'MODEL_TRANSPORT_UNUSABLE')).toBe(true);
  });

  it('遥测字段集合在流式与降级两条路径上完全一致', async () => {
    const streamed = collectTelemetry();
    await createModelClient({
      transport: createFakeTransport({ attempts: [textChunks(['ok'])] }),
      telemetry: streamed.sink,
    }).call(requestOf());

    const degraded = collectTelemetry();
    await createModelClient({
      transport: createFakeTransport({
        streaming: false,
        attempts: [{ response: { text: 'ok', stopReason: 'end_turn', usage: usage() } }],
      }),
      telemetry: degraded.sink,
    }).call(requestOf());

    expect(Object.keys(degraded.last()).sort()).toEqual(Object.keys(streamed.last()).sort());
    expect(Object.keys(streamed.last()).sort()).toEqual([...MODEL_TELEMETRY_KEYS].sort());
  });

  it('只有流式接口的端点在流式被拒后无路可走，明确报错而不是假装成功', async () => {
    const transport = createFakeTransport({
      nonStreaming: false,
      attempts: [{ throws: new ModelError('MODEL_STREAMING_UNSUPPORTED', '本端点不支持流式') }],
    });

    const thrown = await createModelClient({ transport, retry: { sleep: async () => undefined } })
      .call(requestOf())
      .catch((error: unknown) => error);

    expect(isModelError(thrown, 'MODEL_TRANSPORT_UNUSABLE')).toBe(true);
  });

  it('遥测出口抛错不影响调用结果——观测是附加品', async () => {
    const transport = createFakeTransport({ attempts: [textChunks(['好的'])] });

    const outcome = await createModelClient({
      transport,
      telemetry: () => {
        throw new Error('遥测后端挂了');
      },
    }).call(requestOf());

    expect(outcome.result.text).toBe('好的');
  });

  it('非流式路径同样把正式回答与思考过程交付给宿主', async () => {
    const collector = collectEvents();
    const transport = createFakeTransport({
      streaming: false,
      attempts: [
        {
          response: {
            messageId: 'm9',
            text: '改好了',
            reasoning: '先确认单位',
            stopReason: 'end_turn',
            usage: usage(),
          },
        },
      ],
    });

    await createModelClient({ transport, events: collector.sink }).call(requestOf());

    expect(collector.deliveredText('answer')).toBe('改好了');
    expect(collector.deliveredText('reasoning')).toBe('先确认单位');
  });
});

describe('model/client 用量与终止原因', () => {
  it('四项用量与终止原因随结果回传，并汇总到运行级累加器', async () => {
    const transport = createFakeTransport({
      attempts: [
        {
          chunks: [
            { type: 'text_delta', text: 'ok' },
            { type: 'stop', reason: 'end_turn' },
            {
              type: 'usage',
              usage: {
                inputTokens: 900,
                outputTokens: 40,
                cacheReadTokens: 700,
                cacheWriteTokens: 120,
              },
            },
          ],
        },
      ],
    });
    const total = emptyUsage();

    const outcome = await createModelClient({ transport }).call(requestOf(), { usage: total });

    expect(outcome.result.stopReason).toBe('end_turn');
    expect(total).toEqual({
      inputTokens: 900,
      outputTokens: 40,
      cacheReadTokens: 700,
      cacheWriteTokens: 120,
      turns: 1,
      wallMs: 0,
    });
  });

  it('非流式响应缺用量时报错，不静默置零', async () => {
    const transport = createFakeTransport({
      streaming: false,
      attempts: [{ response: { text: 'ok', stopReason: 'end_turn' } }],
    });

    const thrown = await createModelClient({ transport })
      .call(requestOf())
      .catch((error: unknown) => error);

    expect(isModelError(thrown, 'MODEL_USAGE_MISSING')).toBe(true);
  });

  it('非流式响应缺终止原因时报错', async () => {
    const transport = createFakeTransport({
      streaming: false,
      attempts: [{ response: { text: 'ok', usage: usage() } }],
    });

    const thrown = await createModelClient({ transport })
      .call(requestOf())
      .catch((error: unknown) => error);

    expect(isModelError(thrown, 'MODEL_STOP_REASON_MISSING')).toBe(true);
  });
});

describe('model/client 重试的宿主可见性', () => {
  it('限流重试时宿主收到告警级通知，不是长时间无输出', async () => {
    const collector = collectEvents();
    const transport = createFakeTransport({
      attempts: [{ throws: rateLimited() }, textChunks(['好的'])],
    });

    const outcome = await createModelClient({
      transport,
      events: collector.sink,
      retry: { sleep: async () => undefined },
    }).call(requestOf());

    expect(
      collector.events
        .filter((event) => event.type === 'notice')
        .map((event) => {
          const notice = event as { level: string; code?: string };
          return { level: notice.level, code: notice.code };
        }),
    ).toEqual([{ level: 'warn', code: 'MODEL_RETRY' }]);
    expect(outcome.attempts).toBe(2);
    expect(outcome.retries.map((retry) => retry.category)).toEqual(['rate-limit']);
  });

  it('流中途断开后重试，已交付给宿主的增量不重复交付', async () => {
    const collector = collectEvents();
    const transport = createFakeTransport({
      attempts: [
        {
          chunks: [
            { type: 'message_start', messageId: 'm1' },
            { type: 'text_delta', text: '你好' },
          ],
          throws: Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' }),
        },
        {
          chunks: [
            { type: 'message_start', messageId: 'm2' },
            { type: 'text_delta', text: '你好' },
            { type: 'text_delta', text: '，世界' },
            { type: 'stop', reason: 'end_turn' },
            { type: 'usage', usage: usage() },
          ],
        },
      ],
    });

    const outcome = await createModelClient({
      transport,
      events: collector.sink,
      retry: { sleep: async () => undefined },
    }).call(requestOf());

    expect(collector.deliveredText('answer')).toBe('你好，世界');
    expect(collector.deltaCount('answer')).toBe(2);
    expect(outcome.result.text).toBe('你好，世界');
  });

  it('重试后的增量沿用同一条消息标识，宿主不会渲染成两条消息', async () => {
    const collector = collectEvents();
    const transport = createFakeTransport({
      attempts: [
        {
          chunks: [{ type: 'message_start', messageId: 'm1' }],
          throws: Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' }),
        },
        {
          chunks: [
            { type: 'message_start', messageId: 'm2' },
            { type: 'text_delta', text: '好的' },
            { type: 'stop', reason: 'end_turn' },
            { type: 'usage', usage: usage() },
          ],
        },
      ],
    });

    await createModelClient({
      transport,
      events: collector.sink,
      retry: { sleep: async () => undefined },
    }).call(requestOf());

    expect(
      collector.events
        .filter((event) => event.type === 'message.delta')
        .map((event) => (event as { messageId?: string }).messageId),
    ).toEqual(['m1']);
  });

  it('鉴权失败不重试，宿主一条重试通知都收不到', async () => {
    const collector = collectEvents();
    const transport = createFakeTransport({
      attempts: [{ throws: Object.assign(new Error('无效凭证'), { status: 401 }) }],
    });

    const thrown = await createModelClient({ transport, events: collector.sink })
      .call(requestOf())
      .catch((error: unknown) => error);

    expect(isModelError(thrown, 'MODEL_UNAUTHORIZED')).toBe(true);
    expect(collector.events.filter((event) => event.type === 'notice')).toEqual([]);
    expect(transport.requests.length).toBe(1);
  });
});

describe('model/client 上下文超限与缓存降级', () => {
  it('上下文超限时先裁剪历史再重试一次，第二次请求确实更短', async () => {
    const transport = createFakeTransport({
      attempts: [
        { throws: Object.assign(new Error('prompt is too long'), { status: 400 }) },
        textChunks(['好的']),
      ],
    });

    const outcome = await createModelClient({
      transport,
      retry: { sleep: async () => undefined },
    }).call(requestOf(), {
      trimHistory: (messages) => messages.slice(-2),
    });

    expect(transport.requests.map((request) => request.messages.length)).toEqual([4, 2]);
    expect(outcome.attempts).toBe(2);
  });

  it('没有裁剪器时上下文超限直接终止，并给出可分流的错误码', async () => {
    const transport = createFakeTransport({
      attempts: [{ throws: Object.assign(new Error('prompt is too long'), { status: 400 }) }],
    });

    const thrown = await createModelClient({ transport })
      .call(requestOf())
      .catch((error: unknown) => error);

    expect(isModelError(thrown, 'MODEL_CONTEXT_OVERFLOW')).toBe(true);
    expect(transport.requests.length).toBe(1);
  });

  it('装配好的前缀随请求带给传输层，含我们以为稳定的那一段有多长', async () => {
    const transport = createFakeTransport({ attempts: [textChunks(['ok'])] });

    await createModelClient({ transport, cache: createCacheAssembler({ tailSize: 1 }) }).call(
      requestOf(),
    );

    expect(transport.requests[0]?.cache?.segments.map((segment) => segment.kind)).toEqual([
      'system',
      'history',
      'history',
      'history',
    ]);
    expect(transport.requests[0]?.cache?.stablePrefix).toBe(3);
  });

  it('端点不接受缓存字段时剥离后继续，整轮运行不因此失败', async () => {
    const telemetry = collectTelemetry();
    const transport = createFakeTransport({
      attempts: [
        { throws: new ModelError('MODEL_CACHE_UNSUPPORTED', '本端点不认识 cache_control 字段') },
        textChunks(['好的']),
      ],
    });

    const outcome = await createModelClient({
      transport,
      telemetry: telemetry.sink,
      cache: createCacheAssembler(),
      retry: { sleep: async () => undefined },
    }).call(requestOf());

    expect(transport.requests.map((request) => request.cache !== undefined)).toEqual([true, false]);
    expect(outcome.result.text).toBe('好的');
    expect(outcome.cacheApplied).toBe(false);
    expect(telemetry.last()['topos.cache.enabled']).toBe(0);
    expect(telemetry.last()['topos.cache.read_tokens']).toBe(0);
  });

  it('本来就没开缓存却收到"不支持缓存"——无从降级，如实终止而不是空转', async () => {
    const transport = createFakeTransport({
      attempts: [{ throws: new ModelError('MODEL_CACHE_UNSUPPORTED', '不认识 cache_control') }],
    });

    const thrown = await createModelClient({ transport, retry: { sleep: async () => undefined } })
      .call(requestOf())
      .catch((error: unknown) => error);

    expect(isModelError(thrown, 'MODEL_CACHE_UNSUPPORTED')).toBe(true);
    expect(transport.requests.length).toBe(1);
  });

  it('已经是非流式了还说"不支持流式"——没有第二次可降级的余地，终止', async () => {
    const transport = createFakeTransport({
      streaming: false,
      attempts: [{ throws: new ModelError('MODEL_STREAMING_UNSUPPORTED', '本端点不支持流式') }],
    });

    const thrown = await createModelClient({ transport, retry: { sleep: async () => undefined } })
      .call(requestOf())
      .catch((error: unknown) => error);

    expect(isModelError(thrown, 'MODEL_STREAMING_UNSUPPORTED')).toBe(true);
    expect(transport.requests.length).toBe(1);
  });

  it('缓存前部被改写时装配阶段就拒绝，不会把失效的请求发给端点', async () => {
    const transport = createFakeTransport({ attempts: [textChunks(['ok']), textChunks(['ok'])] });
    const client = createModelClient({ transport, cache: createCacheAssembler() });
    await client.call(requestOf());

    const thrown = await client
      .call(requestOf([{ type: 'system.prompt', text: '换了一份提示词' }]))
      .catch((error: unknown) => error);

    expect(isModelError(thrown, 'MODEL_CACHE_PREFIX_MUTATED')).toBe(true);
    expect(transport.requests.length).toBe(1);
  });
});

/**
 * 补零提醒的转达（design D9）。
 *
 * 传输层补了零，宿主必须听得见——否则「这几项成本无从归因」这件事只活在遥测里，
 * 而看着运行输出的人一无所知。判重不在这里做：闸门挂在传输层实例上，跨得过整个会话；
 * 客户端一次运行一个，在这里判重只能做到"每轮一次"，那正是要避免的形态。
 */
describe('model/client 补零提醒对宿主可见', () => {
  const noticesOf = (collector: ReturnType<typeof collectEvents>) =>
    collector.events
      .filter((event) => event.type === 'notice')
      .map((event) => event as { level: string; code?: string; message: string });

  it('流式：用量分块带着补零提醒时，宿主收到一条点名了字段的告警', async () => {
    const collector = collectEvents();
    const transport = createFakeTransport({
      attempts: [
        {
          chunks: [
            { type: 'message_start', messageId: 'm1' },
            { type: 'text_delta', text: '你好' },
            { type: 'stop', reason: 'end_turn' },
            { type: 'usage', usage: usage(), fillNotice: ['cacheWriteTokens'] },
          ],
        },
      ],
    });

    const outcome = await createModelClient({ transport, events: collector.sink }).call(
      requestOf(),
    );

    // 整轮照常收尾——提醒不是失败。
    expect(outcome.result.stopReason).toBe('end_turn');
    expect(
      noticesOf(collector).map((notice) => ({ level: notice.level, code: notice.code })),
    ).toEqual([{ level: 'warn', code: 'MODEL_USAGE_FILLED' }]);
    expect(noticesOf(collector)[0]?.message).toContain('cacheWriteTokens');
  });

  it('非流式：同一条提醒走同一条路——两条路径不该有两套规矩', async () => {
    const collector = collectEvents();
    const transport = createFakeTransport({
      streaming: false,
      attempts: [
        {
          response: {
            text: '你好',
            stopReason: 'end_turn',
            usage: usage(),
            fillNotice: ['cacheReadTokens', 'cacheWriteTokens'],
          },
        },
      ],
    });

    const outcome = await createModelClient({ transport, events: collector.sink }).call(
      requestOf(),
    );

    expect(outcome.result.text).toBe('你好');
    expect(noticesOf(collector).map((notice) => notice.code)).toEqual(['MODEL_USAGE_FILLED']);
    expect(noticesOf(collector)[0]?.message).toContain('cacheReadTokens');
  });

  it('端点四项全给时一条提醒都不发——正常的端点不该被打扰', async () => {
    const collector = collectEvents();
    const transport = createFakeTransport({ attempts: [textChunks(['你好'])] });

    await createModelClient({ transport, events: collector.sink }).call(requestOf());

    expect(noticesOf(collector)).toEqual([]);
  });

  it('传输层再说一次（补零多了一项）时照样转达：判重在传输层，客户端不许自作主张吞掉', async () => {
    const collector = collectEvents();
    const transport = createFakeTransport({
      attempts: [
        {
          chunks: [
            { type: 'stop', reason: 'end_turn' },
            { type: 'usage', usage: usage(), fillNotice: ['cacheWriteTokens'] },
          ],
        },
        {
          chunks: [
            { type: 'stop', reason: 'end_turn' },
            { type: 'usage', usage: usage(), fillNotice: ['cacheReadTokens'] },
          ],
        },
      ],
    });
    const client = createModelClient({ transport, events: collector.sink });

    await client.call(requestOf());
    await client.call(requestOf());

    expect(noticesOf(collector).map((notice) => notice.code)).toEqual([
      'MODEL_USAGE_FILLED',
      'MODEL_USAGE_FILLED',
    ]);
    expect(noticesOf(collector)[1]?.message).toContain('cacheReadTokens');
  });

  it('流式：传输层说「缓存口径是推断的」时，宿主收到一条带上那两个数的告警', async () => {
    const collector = collectEvents();
    const transport = createFakeTransport({
      attempts: [
        {
          chunks: [
            { type: 'text_delta', text: '你好' },
            { type: 'stop', reason: 'end_turn' },
            {
              type: 'usage',
              usage: usage({ inputTokens: 120, cacheReadTokens: 3968 }),
              cacheScopeNotice: true,
            },
          ],
        },
      ],
    });

    const outcome = await createModelClient({ transport, events: collector.sink }).call(
      requestOf(),
    );

    // 整轮照常收尾——推断不是失败。
    expect(outcome.result.stopReason).toBe('end_turn');
    expect(
      noticesOf(collector).map((notice) => ({ level: notice.level, code: notice.code })),
    ).toEqual([{ level: 'warn', code: 'MODEL_USAGE_CACHE_SCOPE_INFERRED' }]);
    // 判断口径的全部证据就是这两个数，缺一条这句提醒就没法验证。
    expect(noticesOf(collector)[0]?.message).toContain('3968');
    expect(noticesOf(collector)[0]?.message).toContain('120');
  });

  it('非流式：同一条提醒走同一条路——两条路径不该有两套规矩', async () => {
    const collector = collectEvents();
    const transport = createFakeTransport({
      streaming: false,
      attempts: [
        {
          response: {
            text: '你好',
            stopReason: 'end_turn',
            usage: usage({ inputTokens: 120, cacheReadTokens: 3968 }),
            cacheScopeNotice: true,
          },
        },
      ],
    });

    const outcome = await createModelClient({ transport, events: collector.sink }).call(
      requestOf(),
    );

    expect(outcome.result.text).toBe('你好');
    expect(noticesOf(collector).map((notice) => notice.code)).toEqual([
      'MODEL_USAGE_CACHE_SCOPE_INFERRED',
    ]);
    expect(noticesOf(collector)[0]?.message).toContain('3968');
  });
});

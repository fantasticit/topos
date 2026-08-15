/**
 * 模型客户端：流式优先、分级重试、缓存断点三件事的装配处。
 *
 * 一次 `call()` 内部可能发生多次尝试，但对宿主而言只是**一条消息**：
 * 增量的水位、消息标识、缓存基线都跨尝试保持，因此断流重试不会让宿主看到
 * 重复的半句话或凭空多出来的第二条消息。
 *
 * 三条降级路径共用同一套机制（`retry.ts` 的 `adapt-once`），因为它们的形状是一样的：
 * **改一次请求，再试一次，不成就终止**。
 *
 *  - 端点不支持流式 → 关掉流式（降级事实进遥测，design D2）；
 *  - 端点不认缓存字段 → 剥掉缓存计划（`topos.cache.read_tokens` 恒为 0 即可识别，D4）；
 *  - 上下文超限 → 裁剪历史（**只裁一次**，D3）。
 */
import type { Usage } from '../protocol/events.js';
import type { ModelMessage } from '../session/types.js';

import { CACHE_TELEMETRY_KEYS, cacheTelemetryFields, type CacheAssembler } from './cache.js';
import { accumulateUsage, finalizeResult } from './result.js';
import { callWithRetry, type RetryAttemptInfo, type RetryOptions } from './retry.js';
import { createDeliveryTracker, readModelStream, type DeliveryTracker } from './stream.js';
import { cacheScopeNoticeMessage, fillNoticeMessage } from './usage.js';
import {
  ModelError,
  type Adaptation,
  type AssembledCache,
  type ModelCallRequest,
  type ModelCallResult,
  type ModelDegradation,
  type ModelEventSink,
  type ModelTelemetrySink,
  type ModelTransport,
  type ModelUsage,
  type TransportRequest,
  type UsageField,
} from './types.js';

/** 遥测字段名全集。测试据此断言流式与降级两条路径的可观测性完全一致。 */
export const MODEL_TELEMETRY_KEYS = [
  'topos.model.transport',
  'topos.model.name',
  'topos.model.streamed',
  'topos.model.stream_degraded',
  'topos.model.attempts',
  'topos.model.retries',
  'topos.model.stop_reason',
  'topos.model.input_tokens',
  'topos.model.output_tokens',
  ...CACHE_TELEMETRY_KEYS,
] as const;

export interface ModelClientOptions {
  readonly transport: ModelTransport;
  /** 宿主可见事件（增量与重试通知）的出口。 */
  readonly events?: ModelEventSink | undefined;
  readonly telemetry?: ModelTelemetrySink | undefined;
  readonly retry?: RetryOptions | undefined;
  /** 提示词缓存装配器。不传即不启用缓存断点。 */
  readonly cache?: CacheAssembler | undefined;
}

export interface ModelCallOptions {
  readonly signal?: AbortSignal | undefined;
  /**
   * 上下文超限时如何裁剪历史。返回 `undefined` 或没变短即表示裁不动，此时立即终止。
   *
   * 裁剪由调用方给：**只有循环层知道哪些消息可以丢**（成对的工具调用与结果不能拆散），
   * 客户端在这里瞎裁会造出模型看不懂的历史。
   */
  readonly trimHistory?: (messages: readonly ModelMessage[]) => readonly ModelMessage[] | undefined;
  /** 运行级用量累加器；传入即就地累加（design D9 的逐级汇总）。 */
  readonly usage?: Usage | undefined;
}

export interface ModelCallOutcome {
  readonly result: ModelCallResult;
  /** 一共尝试了几次（含首次）。 */
  readonly attempts: number;
  /** 本次调用最终是不是流式完成的。false 即走了降级路径。 */
  readonly streamed: boolean;
  readonly cacheApplied: boolean;
  readonly retries: readonly RetryAttemptInfo[];
  /**
   * 本次调用发生过的降级，供**循环层写进会话日志**（design D2：日志与遥测都要留痕）。
   * 遥测那一半已经在本文件里发了；日志那一半在这里交棒，因为客户端不认识会话。
   */
  readonly degradations: readonly ModelDegradation[];
}

export interface ModelClient {
  call(request: ModelCallRequest, options?: ModelCallOptions): Promise<ModelCallOutcome>;
}

interface CallState {
  messages: readonly ModelMessage[];
  streaming: boolean;
  streamDegraded: boolean;
  cacheApplied: boolean;
  /** 缓存是**试过之后被端点拒绝**才关掉的（与"压根没开缓存"不是一回事）。 */
  cacheDegraded: boolean;
  plan: AssembledCache | undefined;
  messageId: string | undefined;
  attempts: number;
  readonly delivery: DeliveryTracker;
  readonly retries: RetryAttemptInfo[];
}

/**
 * 把状态位翻译成降级事实。
 *
 * 触发码取自当时那次重试记录，而不是"最后一次错误"：一次调用里可能先撞流式不支持、
 * 再撞缓存不支持，只留最后一个码会让先发生的那次降级失去归因。
 */
function degradationsOf(state: CallState): readonly ModelDegradation[] {
  const codeFor = (adaptation: Adaptation): string | undefined =>
    state.retries.find((retry) => retry.adaptation === adaptation)?.code;
  const list: ModelDegradation[] = [];
  if (state.streamDegraded) {
    list.push({
      kind: 'streaming',
      code: codeFor('disable-streaming'),
      message:
        '本次模型调用降级为非流式。流式是默认路径：超过十分钟的非流式请求会被上游拒绝，' +
        '长期停在这条路上的端点应当尽快修复或更换。',
    });
  }
  if (state.cacheDegraded) {
    list.push({
      kind: 'cache',
      code: codeFor('disable-cache'),
      message:
        '端点不接受提示词缓存字段，本次调用已剥掉缓存计划。' +
        '此后 topos.cache.read_tokens 恒为 0，据此可与"真的没命中缓存"区分开。',
    });
  }
  return list;
}

function report(
  sink: ModelTelemetrySink | undefined,
  fields: Record<string, string | number>,
): void {
  if (sink === undefined) {
    return;
  }
  try {
    sink(fields);
  } catch {
    // 观测是附加品：遥测后端挂了不该把一次本来已经成功的调用也带下水。
  }
}

/** 非流式路径同样要把内容交付给宿主——两条路径的宿主体验不该有第二套规矩。 */
function deliverWhole(
  state: CallState,
  events: ModelEventSink | undefined,
  result: ModelCallResult,
): void {
  if (events === undefined) {
    return;
  }
  for (const [channel, text] of [
    ['answer', result.text],
    ['reasoning', result.reasoning],
  ] as const) {
    const part = state.delivery.undelivered(channel, text);
    if (part !== '') {
      const id = state.messageId ?? result.messageId;
      events(
        id === undefined
          ? { type: 'message.delta', channel, text: part }
          : { type: 'message.delta', channel, text: part, messageId: id },
      );
    }
  }
}

/**
 * 传输层补零后的提醒 → 宿主可见的 `notice`（与重试通知同一条路）。
 *
 * **客户端只转达，不判重**：说不说、说几次由传输层的闸门决定（`usage.ts`）——它挂在
 * 传输层实例上，因此"一个端点只说一次"跨得过整个会话；客户端一次运行一个，
 * 判重挂在这里只能做到"每轮一次"，那正是要避免的形态。
 */
function fillNotice(client: ModelClientOptions, fields: readonly UsageField[]): void {
  if (fields.length === 0) {
    return;
  }
  client.events?.({
    type: 'notice',
    level: 'warn',
    code: 'MODEL_USAGE_FILLED',
    message: fillNoticeMessage(fields),
  });
}

/**
 * 传输层推断了缓存口径 → 宿主可见的 `notice`（与补零提醒同一条路、同一条规矩）。
 *
 * 判重同样归传输层：那是关于**端点**的一句话，客户端一次运行一个，在这里判重
 * 只能做到"每轮一次"。级别用 `warn` 而非 `info`：这一项推错，账单会差一个数量级。
 */
function cacheScopeNotice(client: ModelClientOptions, usage: ModelUsage): void {
  client.events?.({
    type: 'notice',
    level: 'warn',
    code: 'MODEL_USAGE_CACHE_SCOPE_INFERRED',
    message: cacheScopeNoticeMessage(usage),
  });
}

async function attemptOnce(
  state: CallState,
  request: ModelCallRequest,
  client: ModelClientOptions,
  call: ModelCallOptions,
  attempt: number,
): Promise<ModelCallResult> {
  state.attempts = attempt;
  state.plan =
    client.cache !== undefined && client.cache.enabled
      ? client.cache.assemble({
          messages: state.messages,
          tools: request.tools,
          metadata: request.metadata,
        })
      : undefined;
  const transportRequest: TransportRequest = {
    ...request,
    messages: state.messages,
    stream: state.streaming,
    cache: state.plan,
  };
  const context = { signal: call.signal, attempt };

  if (state.streaming && client.transport.stream !== undefined) {
    return readModelStream(client.transport.stream(transportRequest, context), {
      events: client.events,
      delivery: state.delivery,
      messageId: state.messageId,
      onMessageStart: (id) => {
        state.messageId = state.messageId ?? id;
      },
      onFillNotice: (fields) => {
        fillNotice(client, fields);
      },
      onCacheScopeNotice: (usage) => {
        cacheScopeNotice(client, usage);
      },
    });
  }
  if (client.transport.complete === undefined) {
    throw new ModelError(
      'MODEL_TRANSPORT_UNUSABLE',
      `传输层 ${client.transport.id} 既不支持流式也不支持非流式，无法完成任何模型调用。`,
    );
  }
  const response = await client.transport.complete(transportRequest, context);
  const result = finalizeResult({
    messageId: response.messageId,
    text: response.text ?? '',
    reasoning: response.reasoning ?? '',
    toolCalls: response.toolCalls ?? [],
    stopReason: response.stopReason,
    rawStopReason: response.rawStopReason,
    usage: response.usage,
  });
  fillNotice(client, response.fillNotice ?? []);
  if (response.cacheScopeNotice === true) {
    cacheScopeNotice(client, result.usage);
  }
  deliverWhole(state, client.events, result);
  return result;
}

/**
 * 三种改法。每种只会被 `retry.ts` 用一次，返回 false 表示"改不动"，此时立即终止——
 * 空转的重试比不重试更糟：它把一个确定的失败拖成一个看起来像卡死的失败。
 */
function createAdapters(
  state: CallState,
  client: ModelClientOptions,
  call: ModelCallOptions,
): NonNullable<RetryOptions['adapt']> {
  return {
    'trim-history': () => {
      const trimmed = call.trimHistory?.(state.messages);
      if (trimmed === undefined || trimmed.length >= state.messages.length) {
        return false;
      }
      state.messages = trimmed;
      // 裁剪必然让缓存前缀短掉一截，这是一次**已知且合法**的失效：显式重设基线，
      // 否则下一次装配会把它当成"有人删了历史前部"而拒绝。
      client.cache?.rebase();
      return true;
    },
    'disable-cache': () => {
      if (client.cache === undefined || !client.cache.disable()) {
        return false;
      }
      state.cacheApplied = false;
      state.cacheDegraded = true;
      state.plan = undefined;
      return true;
    },
    'disable-streaming': () => {
      if (!state.streaming) {
        return false;
      }
      state.streaming = false;
      state.streamDegraded = true;
      return true;
    },
  };
}

function retryNotice(client: ModelClientOptions, info: RetryAttemptInfo): void {
  client.events?.({
    type: 'notice',
    level: 'warn',
    code: 'MODEL_RETRY',
    message:
      `模型调用失败（类别 ${info.category}，错误码 ${info.code}），` +
      `第 ${info.attempt} 次尝试后等待 ${info.delayMs} 毫秒重试。`,
  });
}

export function createModelClient(client: ModelClientOptions): ModelClient {
  return {
    async call(request: ModelCallRequest, call: ModelCallOptions = {}): Promise<ModelCallOutcome> {
      if (client.transport.stream === undefined && client.transport.complete === undefined) {
        throw new ModelError(
          'MODEL_TRANSPORT_UNUSABLE',
          `传输层 ${client.transport.id} 既不支持流式也不支持非流式，无法完成任何模型调用。`,
        );
      }
      const streaming = client.transport.stream !== undefined;
      const state: CallState = {
        messages: request.messages,
        streaming,
        // 端点根本没有流式接口，本身就是一次降级事实——不因为"没试过"就不记。
        streamDegraded: !streaming,
        cacheApplied: client.cache?.enabled ?? false,
        cacheDegraded: false,
        plan: undefined,
        messageId: undefined,
        attempts: 0,
        delivery: createDeliveryTracker(),
        retries: [],
      };

      const result = await callWithRetry(
        (attempt) => attemptOnce(state, request, client, call, attempt),
        {
          ...client.retry,
          signal: call.signal,
          adapt: createAdapters(state, client, call),
          onRetry: (info) => {
            state.retries.push(info);
            retryNotice(client, info);
            client.retry?.onRetry?.(info);
          },
        },
      );

      if (call.usage !== undefined) {
        accumulateUsage(call.usage, result.usage);
      }
      report(client.telemetry, {
        'topos.model.transport': client.transport.id,
        'topos.model.name': request.model,
        'topos.model.streamed': state.streaming ? 1 : 0,
        'topos.model.stream_degraded': state.streamDegraded ? 1 : 0,
        'topos.model.attempts': state.attempts,
        'topos.model.retries': state.retries.length,
        'topos.model.stop_reason': result.stopReason,
        'topos.model.input_tokens': result.usage.inputTokens,
        'topos.model.output_tokens': result.usage.outputTokens,
        ...cacheTelemetryFields({
          enabled: state.cacheApplied,
          cache: state.plan,
          usage: result.usage,
        }),
      });

      return {
        result,
        attempts: state.attempts,
        streamed: state.streaming,
        cacheApplied: state.cacheApplied,
        retries: state.retries,
        degradations: degradationsOf(state),
      };
    },
  };
}

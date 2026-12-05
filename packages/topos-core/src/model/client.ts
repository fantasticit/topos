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

import {
  CACHE_TELEMETRY_KEYS,
  cacheTelemetryFields,
  type CacheAssembler,
  type CacheBaseline,
} from './cache.js';
import type { ModelRateLimiter, RateLimitQueueInfo } from './rate-limit.js';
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
  /**
   * 这次调用一共在限流闸前排了多久（毫秒，含各次重试的排队）。
   *
   * **没装闸时恒为 0，而不是缺席**：缺席的话，"没配限流"与"配了但从没排过队"
   * 在监控里不可分——而这两件事的下一步完全不同（前者要去配额度，后者说明额度够用）。
   */
  'topos.model.rate_limit_wait_ms',
  /**
   * 这次调用被砍掉了几条历史。
   *
   * **没砍时恒为 0，而不是缺席**：与上一条同一条理由——缺席的话，"从来没撞过上限"
   * 与"撞过并且悄悄砍掉了一半对话"在监控里不可分，而后者正是用户口中
   * 「模型怎么突然忘了前面说的话」。
   */
  'topos.model.history_trimmed',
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
  /**
   * 请求限流闸。**不传即不限流**，行为与从前一字不差（本包不猜额度，见 `rate-limit.ts`）。
   *
   * 传的是**一个实例**而不是一个数字，这一点是本机制的全部要害：额度是端点上的一份
   * 共享资源，所以"共享"必须是同一个对象。给数字的话，每个派生运行各按那个数造一个闸，
   * 四个派生运行就把 15/min 变成 4 × 15/min——那正是要治的病。
   */
  readonly rateLimiter?: ModelRateLimiter | undefined;
}

export interface ModelCallOptions {
  readonly signal?: AbortSignal | undefined;
  /**
   * 上下文超限时如何裁剪历史。返回 `undefined` 或没变短即表示裁不动，此时立即终止。
   *
   * 裁剪由调用方给：**只有循环层知道哪些消息可以丢**（成对的工具调用与结果不能拆散），
   * 客户端在这里瞎裁会造出模型看不懂的历史。
   */
  readonly trimHistory?: (
    messages: readonly ModelMessage[],
  ) => readonly ModelMessage[] | undefined | Promise<readonly ModelMessage[] | undefined>;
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
  /**
   * 本客户端的缓存基线，**只转出「承认一次合法前部变更」这一个动作**（`CacheBaseline`）。
   *
   * 它必须转出来，因为改写历史前部的那些人不在本模块里：自动压缩把最早一段换成摘要，
   * 那是一次已知且合法的失效，而守卫看到的只是"第 1 段被改写了"，于是抛错终止。
   * 没有这个口子，改写方与持有基线的人之间根本没有通路——本仓真出过这个形态：
   * 自动压缩一触发，当前这一步的模型调用当场炸，且 `MODEL_CACHE_PREFIX_MUTATED`
   * 归 `fatal`，一次都不重试。
   *
   * **不装缓存的客户端这里是 `undefined`**，照 `preview.seam` 那条样板：不接的结果是
   * 明确的降级（没有基线要重设），不是错误。
   */
  readonly cache?: CacheBaseline | undefined;
}

/**
 * 一次历史裁剪到底砍掉了什么。
 *
 * **按对象身份取差集**，不去复算"从哪一头砍了几条"：裁剪函数是**调用方注入的**
 * （`ModelCallOptions.trimHistory`），本模块对它下刀的位置没有任何知情权。照着
 * `loop/history.ts` 今天的做法反推，等于把一份实现细节抄成第二份判据——那两份迟早
 * 不一样，而不一样的时候留痕会安静地报出一段错的序号。
 *
 * 序号跨度是**指回去的那根手指**：被砍掉的内容仍然躺在会话日志里（日志只追加），
 * 每条模型消息都带着自己的出身序号。只说"砍过"而不说砍的是哪一段，事后仍然拼不回
 * 「模型那一步到底看到了什么」。
 */
interface HistoryTrim {
  readonly dropped: number;
  readonly kept: number;
  /** 被砍掉那几条的日志序号跨度。一条都数不出出身时两者都缺省。 */
  readonly fromSeq: number | undefined;
  readonly throughSeq: number | undefined;
}

function historyTrimOf(
  before: readonly ModelMessage[],
  after: readonly ModelMessage[],
): HistoryTrim {
  const survivors = new Set<ModelMessage>(after);
  const seqs = before
    .filter((message) => !survivors.has(message))
    .map((message) => message.origin?.seq)
    .filter((seq): seq is number => typeof seq === 'number');
  return {
    dropped: before.length - after.length,
    kept: after.length,
    fromSeq: seqs.length === 0 ? undefined : Math.min(...seqs),
    throughSeq: seqs.length === 0 ? undefined : Math.max(...seqs),
  };
}

interface CallState {
  messages: readonly ModelMessage[];
  streaming: boolean;
  streamDegraded: boolean;
  cacheApplied: boolean;
  /** 缓存是**试过之后被端点拒绝**才关掉的（与"压根没开缓存"不是一回事）。 */
  cacheDegraded: boolean;
  plan: AssembledCache | undefined;
  /** 历史被砍过一次的话，砍掉了什么。没砍就是 `undefined`。 */
  historyTrim: HistoryTrim | undefined;
  messageId: string | undefined;
  attempts: number;
  /** 本次调用在闸前一共排了多久（含各次重试的排队）。 */
  rateLimitWaitMs: number;
  /** 退化重试时整个换掉（见 {@link abandonSegments}），其余重试一律复用。 */
  delivery: DeliveryTracker;
  readonly retries: RetryAttemptInfo[];
  /** 过闸。**一个客户端一份**，因此判重状态跨得过同一次运行里的多次调用。 */
  readonly gate: QueueGate;
}

/** 取一个额度位，返回排了多久。没装闸时恒为 0 且不做任何事。 */
type QueueGate = (signal: AbortSignal | undefined) => Promise<number>;

function queueNoticeMessage(info: RateLimitQueueInfo): string {
  return (
    `模型请求正在限流队列中等待：额度为每 ${info.windowMs} 毫秒 ${info.limit} 次，` +
    `本次预计等待 ${info.waitMs} 毫秒。同一客户端上并发的请求共享同一份额度，` +
    '队列越长，每个请求等待越久。同一轮拥塞只提示一次。'
  );
}

/**
 * 造一个过闸函数，附带"这一轮拥塞说过没有"的判重。
 *
 * **判重挂在客户端而不是闸上**，尽管闸是共享的：事件出口是每个客户端各自的，而派生运行
 * 那一份被刻意掐掉了（派生运行不继承父运行的事件出口）。判重若挂在共享的闸上，就会出现
 * "拥塞的第一个恰好是派生运行 → 那条通知发进了空出口 → 用户什么也看不到"的形态。
 *
 * 判重的复位条件是**一次没排队的放行**：那说明拥塞过去了，下一次再堵是新的一轮，
 * 值得再说一次。不复位的话，一个跑几小时的会话只会在最开头说一次。
 */
function createQueueGate(client: ModelClientOptions): QueueGate {
  let announced = false;
  return async (signal: AbortSignal | undefined): Promise<number> => {
    const limiter = client.rateLimiter;
    if (limiter === undefined) {
      return 0;
    }
    const waited = await limiter.acquire({
      signal,
      onQueued: (info) => {
        if (announced) {
          return;
        }
        announced = true;
        client.events?.({
          type: 'notice',
          level: 'warn',
          code: 'MODEL_RATE_LIMIT_WAIT',
          message: queueNoticeMessage(info),
        });
      },
    });
    if (waited === 0) {
      announced = false;
    }
    return waited;
  };
}

/**
 * 裁剪那一条留痕的正文。**说人话，并且指得回去。**
 *
 * 用户看到的现象是「模型怎么突然忘了前面说的话」，所以这句话要先回答"发生了什么、
 * 丢了什么"；序号跨度则是给排障与重放用的手指——被砍掉的内容一个字节都没少，
 * 只是这一步的模型没看到，照着那段序号在日志里就能原样翻出来。
 */
function historyTrimMessage(trim: HistoryTrim): string {
  const span =
    trim.fromSeq === undefined || trim.throughSeq === undefined
      ? '（这几条没带出身序号，指不回具体位置）'
      : `（会话日志序号 ${trim.fromSeq} 到 ${trim.throughSeq}）`;
  return (
    `本次请求超出端点的上下文上限，已砍掉较早的 ${trim.dropped} 条历史${span}重发，` +
    `模型这一步只看到剩下的 ${trim.kept} 条。被砍掉的内容仍原样留在会话日志里，` +
    '一个字节都没丢；丢的是模型对那一段对话的记忆——它接下来可能重复问已经问过的事、' +
    '或者忘记先前定下的口径。要根治得压缩历史或换一个窗口更大的模型，' +
    '本次裁剪只是让这一步发得出去。'
  );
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
  if (state.historyTrim !== undefined) {
    list.push({
      kind: 'history',
      code: codeFor('trim-history'),
      message: historyTrimMessage(state.historyTrim),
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
  /*
   * **过闸在这里，不在 `call()` 那一层**：端点数的是它收到的请求数，退避重发的那一次
   * 它照样算。用户实测那条错误就是这个形状——`quota: 15` 而 `used: 31`。
   * 闸放在 `call()` 上的话，一次撞了 429 的调用会连着重发五次而一次都不排队。
   */
  state.rateLimitWaitMs += await state.gate(call.signal);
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
    reasoningReplay: response.reasoningReplay,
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
    'trim-history': async () => {
      const trimmed = await call.trimHistory?.(state.messages);
      if (trimmed === undefined || JSON.stringify(trimmed) === JSON.stringify(state.messages)) {
        return false;
      }
      // **趁两份历史都还在手上记账**：换完之后就再也算不出砍掉的是哪几条了。
      state.historyTrim = historyTrimOf(state.messages, trimmed);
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

/**
 * 退化重试前，**把已经交付出去的那几段收尾，并换一份新水位**。
 *
 * 断流重试复用水位，是因为新流是同一段话重说一遍；退化重试恰恰相反——被中止的是一段
 * 打转的废话，重试要的就是一段**不同**的内容。沿用旧水位的话，新内容与已交付的前缀
 * 对不上，要么被吞掉（比旧的短），要么只露出错位的后半截（比旧的长）。
 *
 * 收尾用现成的 `message.end`：界面据它冻结那一段，重试的增量于是另起一段，而不是
 * 接在循环后面。消息标识一并清掉，重试那一段挂在端点新给的标识上。
 *
 * 被中止的内容**不进会话日志**：这次调用没有结果，循环层只落重试成功的那一次，
 * 模型下一步看到的历史里也就没有它。
 */
function abandonSegments(state: CallState, events: ModelEventSink | undefined): void {
  for (const channel of ['answer', 'reasoning'] as const) {
    if (state.delivery.deliveredLength(channel) === 0) {
      continue;
    }
    events?.(
      state.messageId === undefined
        ? { type: 'message.end', channel }
        : { type: 'message.end', channel, messageId: state.messageId },
    );
  }
  state.delivery = createDeliveryTracker();
  state.messageId = undefined;
}

function retryNotice(client: ModelClientOptions, info: RetryAttemptInfo): void {
  if (info.category === 'degenerate-output') {
    client.events?.({
      type: 'notice',
      level: 'warn',
      code: info.code,
      message:
        '模型输出陷入重复，本次生成已中止，正在自动重新生成一次。' +
        '上方被中止的那一段只在此处显示，不会写入对话记录，也不会发给模型。',
    });
    return;
  }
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
  // 一个客户端一份：判重要跨得过多次调用（见 `createQueueGate`）。
  const gate = createQueueGate(client);
  return {
    // 只转出 `rebase`：装配与降级仍然只归本模块（见 `ModelClient.cache` 的说明）。
    ...(client.cache === undefined ? {} : { cache: { rebase: () => client.cache?.rebase() } }),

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
        historyTrim: undefined,
        messageId: undefined,
        attempts: 0,
        rateLimitWaitMs: 0,
        delivery: createDeliveryTracker(),
        retries: [],
        gate,
      };

      const result = await callWithRetry(
        (attempt) => attemptOnce(state, request, client, call, attempt),
        {
          ...client.retry,
          signal: call.signal,
          adapt: createAdapters(state, client, call),
          onRetry: (info) => {
            state.retries.push(info);
            if (info.category === 'degenerate-output') {
              abandonSegments(state, client.events);
            }
            retryNotice(client, info);
            client.retry?.onRetry?.(info);
          },
        },
      ).catch((error: unknown) => {
        // 最终失败或取消也必须关闭已经交付的段；中间重试仍复用原水位。
        abandonSegments(state, client.events);
        throw error;
      });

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
        'topos.model.rate_limit_wait_ms': state.rateLimitWaitMs,
        // design D2 要求降级在**日志与遥测**里都留痕。日志那一半在 `loop/step.ts`，
        // 这里是遥测那一半：0 与 >0 的差别就是"这一步模型少看了几条"。
        'topos.model.history_trimmed': state.historyTrim?.dropped ?? 0,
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

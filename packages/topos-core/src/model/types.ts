/**
 * 模型客户端的词汇表：分块、结果、传输端口、错误与缓存计划的**类型**。
 *
 * 三条贯穿本模块的原则，写在这里是因为它们决定了下面每一个类型的形状：
 *
 *  1. **流式是默认，不是可选**（design D2）。预计运行超过十分钟的非流式请求会被上游
 *     拒绝，而实测一次生成就有 908 秒。因此传输端口的第一等公民是 `stream`，
 *     `complete` 只是端点确实不支持流式时的降级路径，且降级必须留痕。
 *  2. **用量与终止原因是必填事实**（design D9）。二者缺失时报错，绝不静默置零——
 *     置零的用量比没有用量更糟：它看起来像一次免费的调用，成本归因整体作废。
 *  3. **保留下层接缝的结构化错误**（design D3 铁律）。`ModelError.code` 因此是
 *     `string` 而非本模块的闭合枚举：`SANDBOX_UNAVAILABLE`、`ECONNRESET` 这类
 *     下层已经给出的码原样带上来，不被替换成本模块最近的泛化分类。
 */
import type { AgentEvent, FailureOrigin, ToposError } from '../protocol/events.js';
import type { ModelMessage, ReasoningReplay, ToolCallRecord } from '../session/types.js';

export type { ReasoningReplay } from '../session/types.js';

// ── 终止原因与用量 ────────────────────────────────────────────────────────

/**
 * 一次模型调用的终止原因，**模型侧的事实**。
 *
 * 运行级的「达到最大轮数」不在其列：那是循环的判断而非模型说的话，
 * 混在一起就会出现「模型说它结束了」与「我们不让它继续了」无法区分的伪成功
 * （见 `result.ts` 的 `resolveRunStop`）。
 *
 * `unknown` 同样是**模型侧的事实**：端点确实说了它为什么停，只是那个值不在本表里
 * （实测有兼容端点回 `insufficient_system_resource`）。它与「端点压根没说」
 * 泾渭分明——后者是 `undefined`，仍按 `MODEL_STOP_REASON_MISSING` 报错。
 * 把认不出的值折成 `end_turn` 才是真正危险的做法：截断的输出往往看着是完整的。
 * 原样收到的那个字符串由 `rawStopReason` 携带，不得丢弃——排查时唯一能回答
 * 「到底收到了什么」的就是它。
 */
export const MODEL_STOP_REASONS = [
  'end_turn',
  'tool_use',
  'max_output_tokens',
  'stop_sequence',
  'refusal',
  'unknown',
] as const;
export type ModelStopReason = (typeof MODEL_STOP_REASONS)[number];

export function isModelStopReason(value: unknown): value is ModelStopReason {
  return (MODEL_STOP_REASONS as readonly unknown[]).includes(value);
}

/** 一次调用的四项用量。缓存读写分列——二者计价不同，合并后无法归因成本。 */
export interface ModelUsage {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadTokens: number;
  readonly cacheWriteTokens: number;
}

/** 四项一个都不能少。写成常量数组，校验与文档共用同一份清单。 */
export const MODEL_USAGE_FIELDS = [
  'inputTokens',
  'outputTokens',
  'cacheReadTokens',
  'cacheWriteTokens',
] as const;

/**
 * 四项用量的字段名。
 *
 * 定义在这里而不是 `usage.ts`：分块与响应都要带「补了哪几项」的清单，把它留在归一
 * 那个文件里，本文件就得反过来依赖它——一条只为一个字符串联合而存在的循环依赖。
 */
export type UsageField = (typeof MODEL_USAGE_FIELDS)[number];

// ── 失败分级的词汇 ────────────────────────────────────────────────────────

/** 失败类别（design D3 的分级表的行）。策略表在 `retry.ts`。 */
export const FAILURE_CATEGORIES = [
  'rate-limit',
  'overloaded',
  'network',
  'context-overflow',
  'cache-unsupported',
  'streaming-unsupported',
  'auth',
  /**
   * 账户额度或余额耗尽（402，或端点的余额耗尽码）。与限流同为 429 时也优先归到这里：
   * 限流等一会儿就好，余额耗尽等多久都不会好，退避重试只会拖长用户的等待。
   */
  'quota-exhausted',
  'not-found',
  'sandbox-unavailable',
  /** 模型输出陷入逐字节的周期重复（判据在 `degenerate.ts`）。 */
  'degenerate-output',
  'fatal',
] as const;
export type FailureCategory = (typeof FAILURE_CATEGORIES)[number];

/**
 * 「改一次再试一次」的三种改法。
 *
 * 它们不是重试，是**换个请求再试**：盲目重发同一个请求只会得到同一个拒绝。
 * 每种改法在一次调用内**至多用一次**，这是不会退化成无限重试的机械保证。
 */
export const ADAPTATIONS = ['trim-history', 'disable-cache', 'disable-streaming'] as const;
export type Adaptation = (typeof ADAPTATIONS)[number];

/**
 * 已经发生的降级事实（design D2：降级必须在**日志与遥测**中都留痕）。
 *
 * 客户端只**如实回报**发生了哪几种降级，不负责写日志：日志要 `SessionLog`，
 * 而那是循环层才有的装配。把它塞进模型客户端，客户端就得认识会话——
 * 一个只该认识"请求进、结果出"的模块从此多了一条通往持久层的依赖。
 */
export const MODEL_DEGRADATION_KINDS = ['streaming', 'cache', 'history'] as const;
export type ModelDegradationKind = (typeof MODEL_DEGRADATION_KINDS)[number];

/**
 * `history` 为什么必须在这张表里。
 *
 * 三种改法（`ADAPTATIONS`）里有两种早就在这张表上，唯独 `trim-history` 不在——
 * 于是端点拒了一次、客户端**砍掉一半历史重发**、成功了就不抛错，会话日志里
 * 一个字都没有。用户侧的现象是「模型怎么突然忘了前面说的话」，而没有任何一处
 * 说得出为什么。
 *
 * 它还比另外两种更该记：流式与缓存降级改的是**怎么发**，裁剪改的是**发什么**——
 * 被砍掉的那一半曾经在请求里、现在不在了，而重放日志得到的历史比模型真正看到的
 * 多出一截。不记这一笔，那个差没有任何一处说得出来。
 */
export interface ModelDegradation {
  readonly kind: ModelDegradationKind;
  /** 触发降级的错误码；端点压根没有该能力（而非试过才知道）时缺省。 */
  readonly code: string | undefined;
  readonly message: string;
}

// ── 提示词缓存前缀 ────────────────────────────────────────────────────────

/**
 * 前缀里的三类段（design D4）。顺序即前缀顺序，不得调换。
 *
 * **它们不再是"断点"**：显式缓存断点在 OpenAI 形状的接口上不存在，缓存由端点对
 * 稳定前缀自动施加，我们既指定不了位置，也收不到「此处设了断点」的确认。留下的是
 * 「前缀由哪几段构成」这件事本身——它是**追加式守卫**的判据，而守卫如今就是
 * 缓存策略本身。
 */
export const CACHE_SEGMENT_KINDS = ['system', 'metadata', 'history'] as const;
export type CacheSegmentKind = (typeof CACHE_SEGMENT_KINDS)[number];

/**
 * 缓存前缀里的一段。
 *
 * `id` 是**内容寻址**的（取内容摘要），不是位置或序号：靠位置认段，
 * 「在前面插了一段」和「把整段重写了」就会长得一模一样，而两者的诊断完全不同。
 */
export interface CacheSegment {
  readonly kind: CacheSegmentKind;
  readonly id: string;
  readonly digest: string;
}

/**
 * 一次装配出来的前缀。
 *
 * `stablePrefix` 是**我们认为逐字节稳定的那前几段**（尾部几条每轮都在变，不算数）。
 * 它不下发给端点——没有那样的字段可发——只进遥测：既然无法指定缓存位置，
 * 「我们以为稳定的前缀有多长」与「端点实际报了多少命中量」放在一起，
 * 才能看出前缀是不是被谁动过了。
 */
export interface AssembledCache {
  readonly segments: readonly CacheSegment[];
  readonly stablePrefix: number;
}

/** 破坏追加式装配的四种形态。四种都会让该位置之后的缓存全部失效，故一律拒绝。 */
export const CACHE_VIOLATION_KINDS = ['inserted', 'reordered', 'rewritten', 'removed'] as const;
export type CacheViolationKind = (typeof CACHE_VIOLATION_KINDS)[number];

export interface CacheViolation {
  readonly kind: CacheViolationKind;
  /** 前缀里第一处对不上的段下标。它之后的缓存全部作废。 */
  readonly index: number;
  readonly segmentKind: CacheSegmentKind;
}

// ── 错误 ──────────────────────────────────────────────────────────────────

/** 本模块自己产生的错误码。下层接缝的码（如 `SANDBOX_UNAVAILABLE`）不在此列，原样保留。 */
export const MODEL_ERROR_CODES = [
  'MODEL_RATE_LIMITED',
  'MODEL_OVERLOADED',
  'MODEL_NETWORK',
  'MODEL_CONTEXT_OVERFLOW',
  'MODEL_BAD_REQUEST',
  'MODEL_UNAUTHORIZED',
  'MODEL_QUOTA_EXHAUSTED',
  'MODEL_NOT_FOUND',
  'MODEL_USAGE_MISSING',
  /**
   * 用量自相矛盾。
   *
   * **本包自带的传输层不再抛它**：唯一会撞上的形态是「缓存命中量大于输入量」，
   * 而那在长稳定前缀下是常态，正确处置是按唯一不产生负数的口径记账并如实标记为推断
   * （见 `openai/usage.ts`），不是让一次已经答完的运行死在记账上。码留在表里的理由
   * 与 `MODEL_MALFORMED_TOOL_INPUT` 一字不差：部署方自实现的传输层若真遇到无从解释的
   * 用量，用的应当是这个码。
   */
  'MODEL_USAGE_INCONSISTENT',
  'MODEL_STOP_REASON_MISSING',
  'MODEL_MALFORMED_STREAM',
  /** 模型输出陷入周期重复，本次生成被中止（`degenerate.ts`）。 */
  'MODEL_DEGENERATE_OUTPUT',
  /**
   * 工具入参不是合法 JSON。
   *
   * **本包自带的两条路径都不再抛它**：流式截断导致入参残缺是常见情形，正确处置是把
   * 「你给的入参不是合法 JSON」当作工具结果回灌给模型让它重发（见 `stream.ts` 的
   * `closeToolCall` 与 `loop/pipeline.ts`），而不是终止整次运行。码留在表里是因为
   * 它仍是本模块词汇表的一部分：部署方自实现的传输层若真要以异常表达这件事，
   * 用的应当是这个码，而不是自己另造一个。
   */
  'MODEL_MALFORMED_TOOL_INPUT',
  'MODEL_STREAMING_UNSUPPORTED',
  'MODEL_CACHE_UNSUPPORTED',
  'MODEL_CACHE_PREFIX_MUTATED',
  'MODEL_TRANSPORT_UNUSABLE',
  /** 限流闸的额度配置不可用（0 / 负数 / 非整数）。这是配置错误，在装配处就拒绝。 */
  'MODEL_RATE_LIMIT_INVALID',
  'MODEL_ABORTED',
  'MODEL_UNKNOWN',
] as const;
export type ModelErrorCode = (typeof MODEL_ERROR_CODES)[number];

export interface ModelErrorInit {
  readonly status?: number | undefined;
  /** 端点给出的重试提示（毫秒）。头部解析是传输层的事，这里只接归一后的毫秒数。 */
  readonly retryAfterMs?: number | undefined;
  readonly cause?: unknown;
  readonly category?: FailureCategory | undefined;
  readonly retryable?: boolean | undefined;
  /** 一共尝试了几次（含首次）。终止时由重试引擎补上。 */
  readonly attempts?: number | undefined;
  /** 终止前用掉了哪几种改法。用来回答「裁剪过没有」。 */
  readonly adaptations?: readonly Adaptation[] | undefined;
  readonly violation?: CacheViolation | undefined;
  /** 失败出处（来源快照与模型名）。只有持有来源档案的一方（宿主的传输层）填得出来。 */
  readonly origin?: FailureOrigin | undefined;
}

/**
 * 模型侧的统一错误。
 *
 * `code` 刻意是 `string`：**适配器必须保留下层接缝的结构化错误**，不得替换成
 * 自己最近的泛化分类。把码收窄成本模块的枚举，等于逼每个下层错误在进入本模块时
 * 丢掉自己的身份——那正是要禁的事。
 */
export class ModelError extends Error {
  readonly code: string;
  readonly status: number | undefined;
  readonly retryAfterMs: number | undefined;
  readonly category: FailureCategory | undefined;
  readonly retryable: boolean;
  readonly attempts: number | undefined;
  readonly adaptations: readonly Adaptation[] | undefined;
  readonly violation: CacheViolation | undefined;
  readonly origin: FailureOrigin | undefined;

  constructor(code: string, message: string, init: ModelErrorInit = {}) {
    super(message, init.cause === undefined ? undefined : { cause: init.cause });
    this.name = 'ModelError';
    this.code = code;
    this.status = init.status;
    this.retryAfterMs = init.retryAfterMs;
    this.category = init.category;
    this.retryable = init.retryable ?? false;
    this.attempts = init.attempts;
    this.adaptations = init.adaptations;
    this.violation = init.violation;
    this.origin = init.origin;
  }

  /** 复制并补上终止时才知道的上下文。**不改 code**——身份必须一路带到宿主。 */
  withContext(extra: Pick<ModelErrorInit, 'attempts' | 'adaptations' | 'origin'>): ModelError {
    return new ModelError(this.code, this.message, {
      status: this.status,
      retryAfterMs: this.retryAfterMs,
      category: this.category,
      retryable: this.retryable,
      cause: this.cause,
      violation: this.violation,
      attempts: extra.attempts ?? this.attempts,
      adaptations: extra.adaptations ?? this.adaptations,
      origin: extra.origin ?? this.origin,
    });
  }

  /** 转成协议层的结构化错误，宿主可直接消费。 */
  toToposError(): ToposError {
    return {
      code: this.code,
      message: this.message,
      retryable: this.retryable,
      ...(this.category === undefined ? {} : { category: this.category }),
      ...(this.attempts === undefined ? {} : { attempts: this.attempts }),
      ...(this.origin === undefined ? {} : { origin: this.origin }),
    };
  }
}

export function isModelError(value: unknown, code?: string): value is ModelError {
  return value instanceof ModelError && (code === undefined || value.code === code);
}

// ── 流式分块 ──────────────────────────────────────────────────────────────

/**
 * 传输层归一后的分块。
 *
 * 各家端点的线上格式差异很大（事件名、嵌套层次、增量粒度），归一的活儿由**传输层**
 * 干；本模块只认这一套词汇。`unknown` 是逃生舱：认不出的块被忽略而不是让整条流失败，
 * 否则端点加一个新块类型就能把所有运行打挂。
 */
export type ModelStreamChunk =
  | { readonly type: 'message_start'; readonly messageId?: string }
  | { readonly type: 'text_delta'; readonly text: string }
  | { readonly type: 'reasoning_delta'; readonly text: string }
  | { readonly type: 'tool_call_start'; readonly callId: string; readonly name: string }
  | {
      readonly type: 'tool_call_input_delta';
      readonly callId: string;
      readonly partialJson: string;
    }
  | { readonly type: 'tool_call_end'; readonly callId: string }
  | {
      readonly type: 'stop';
      readonly reason: ModelStopReason;
      /**
       * 端点原样回的终止原因字符串。**只在 `reason` 表达不完它时携带**——
       * 认得出的值已经由 `reason` 说清楚了，再带一份只会有两处真相。
       *
       * 本包自带的传输层只在 `reason === 'unknown'` 时带它。传输层若把一个自相矛盾的
       * 收尾（说 `tool_use` 却一个调用都没有）原样交上来，也可以顺手带上原文：
       * `finalizeResult` 会把它折成 `unknown`，那时的留痕就是端点亲口说的那个词，
       * 而不是本端翻译过的词。
       */
      readonly rawReason?: string;
    }
  | {
      readonly type: 'usage';
      readonly usage: ModelUsage;
      /**
       * 本次补了零、且**该对宿主说一声**的字段（闸门见 `usage.ts`）。
       *
       * 已经提醒过的、以及部署方预先声明过的都不在其列，因此它**不是**补零清单本身：
       * 那份如实的记录走遥测（传输层的用量观察），这里只是"要不要说话"。
       * 缺省即这次没什么可说的。
       */
      readonly fillNotice?: readonly UsageField[];
      /**
       * 本次的缓存口径是**推断出来的**，且该对宿主说一声（闸门同上，只说一次）。
       *
       * 与 `fillNotice` 一样只是"要不要说话"：推断这件事本身如实进传输层的用量观察
       * （`cacheScopeInferred`）。置位时 `usage` 里的 `inputTokens` 未做减法。
       */
      readonly cacheScopeNotice?: true;
    }
  /** 推理续传状态（对 core 不透明），一次调用至多一块；读取端原样放进结果。 */
  | { readonly type: 'reasoning_replay'; readonly replay: ReasoningReplay }
  | { readonly type: 'unknown'; readonly raw: unknown };

// ── 请求与结果 ────────────────────────────────────────────────────────────

/** 工具模式。内容对本模块不透明，只参与缓存断点①的摘要。 */
export interface ToolSchema {
  readonly name: string;
  readonly description?: string;
  readonly schema: unknown;
}

export interface ModelCallRequest {
  readonly thinking?: import('../protocol/thinking.js').ThinkingRequest;
  readonly model: string;
  /**
   * 模型历史，**只能来自会话日志的投影**（P1 的 `deriveMessages`）：
   * 它带着出身戳，手搓的对象造不出来。「模型可见即已记录」由此在本模块入口成立。
   */
  readonly messages: readonly ModelMessage[];
  readonly tools?: readonly ToolSchema[];
  /** 扩展与条目元数据——缓存断点②的内容。 */
  readonly metadata?: readonly string[];
  readonly maxOutputTokens?: number;
  readonly temperature?: number | undefined;
  readonly topP?: number | undefined;
  /**
   * 历史里 `blob` 块的字节，按定位符索引，由循环在请求前从对象库取好
   * （`loop/inline-media.ts`）。传输层不碰对象库：**不在这张表里的定位符一律丢弃**，
   * 与没有这张表时的行为一致。
   */
  readonly inlineMedia?: Readonly<Record<string, InlineMedia>> | undefined;
}

/** 一份随请求内联发出的媒体。 */
export interface InlineMedia {
  readonly mediaType: string;
  readonly base64: string;
}

/**
 * 真正交给传输层的东西：请求本身 + 本次的流式意图与缓存前缀。
 *
 * **`cache` 不是一个待下发的字段**。OpenAI 形状的接口上缓存是隐式的，没有任何位置
 * 可以标记，本包自带的传输层因此完全不看它。它仍然随请求带下来，是因为传输端口是
 * 通用的：部署方若自己实现一个仍认显式缓存标记的传输层，需要拿到这份前缀；
 * 而任何传输层都可以据它把「我们以为的稳定前缀」写进自己的遥测。
 */
export interface TransportRequest extends ModelCallRequest {
  readonly stream: boolean;
  readonly cache?: AssembledCache | undefined;
}

export interface TransportContext {
  readonly signal?: AbortSignal | undefined;
  /** 第几次尝试（从 1 开始）。传输层可据此调整自己的超时。 */
  readonly attempt: number;
}

/** 不进入会话循环的单轮文本请求；仍必须经过同一份模型传输接缝。 */
export interface AuxiliaryPromptRequest {
  readonly model: string;
  readonly prompt: string;
  readonly temperature?: number | undefined;
  /** 输出上限。连接探测用它发一次最小生成；缺省按各线上形状原来的行为。 */
  readonly maxOutputTokens?: number | undefined;
}

/** 向量化请求；端点与凭据仍由具体 `ModelTransport` 持有。 */
export interface EmbeddingTransportRequest {
  readonly model: string;
  readonly input: readonly string[];
  readonly dimensions?: number | undefined;
}

export interface ModelCatalogEntry {
  readonly id: string;
  readonly ownedBy?: string | undefined;
  /** 以下字段只有端点在 `/models` 里自己报了才有；缺席不代表没有。 */
  readonly displayName?: string | undefined;
  readonly contextWindow?: number | undefined;
  readonly maxOutputTokens?: number | undefined;
  readonly inputModalities?: readonly ('text' | 'image' | 'audio' | 'video')[] | undefined;
}

/**
 * 端点的**原始**响应：每一项都可缺。缺什么由 `result.ts` 判定并报错，
 * 而不是在类型上假装它们一定在——那会把校验的必要性从代码里抹掉。
 */
export interface ModelCallResponse {
  readonly messageId?: string;
  readonly text?: string;
  readonly reasoning?: string;
  readonly toolCalls?: readonly ToolCallRecord[];
  readonly stopReason?: ModelStopReason;
  /** 与 `ModelStreamChunk.rawReason` 同义：非流式那条路的同一件事。 */
  readonly rawStopReason?: string;
  readonly usage?: unknown;
  /** 与 `ModelStreamChunk` 的 `fillNotice` 同义：非流式那条路的同一件事。 */
  readonly fillNotice?: readonly UsageField[];
  /** 与 `ModelStreamChunk` 的 `cacheScopeNotice` 同义：非流式那条路的同一件事。 */
  readonly cacheScopeNotice?: true;
  /** 与 `reasoning_replay` 分块同义：非流式那条路的同一件事。 */
  readonly reasoningReplay?: ReasoningReplay;
}

/** 校验通过的一次调用结果。用量与终止原因在这里是必填。 */
export interface ModelCallResult {
  readonly messageId: string | undefined;
  readonly text: string;
  readonly reasoning: string;
  readonly toolCalls: readonly ToolCallRecord[];
  readonly stopReason: ModelStopReason;
  /**
   * 端点原样回的终止原因字符串，`stopReason === 'unknown'` 时非空。
   *
   * 它一路带到循环层与会话日志，是**唯一**能回答「到底收到了什么」的东西：
   * 没有它，一次以「终止原因未知」收尾的运行在事后是不可排查的。
   */
  readonly rawStopReason: string | undefined;
  readonly usage: ModelUsage;
  /** 传输层交出的推理续传状态；循环原样写进 `assistant.message`。 */
  readonly reasoningReplay?: ReasoningReplay;
}

/**
 * 传输端口。两个方法都可选，但**不能都没有**——那种传输层无法完成任何调用，
 * 客户端会以 `MODEL_TRANSPORT_UNUSABLE` 拒绝，而不是返回一个空回复。
 */
export interface ModelTransport {
  readonly id: string;
  readonly stream?: (
    request: TransportRequest,
    context: TransportContext,
  ) => AsyncIterable<ModelStreamChunk>;
  readonly complete?: (
    request: TransportRequest,
    context: TransportContext,
  ) => Promise<ModelCallResponse>;
  /** 可选辅助能力：同一传输实现上的单轮文本补全。 */
  readonly completePrompt?: (
    request: AuxiliaryPromptRequest,
    context: TransportContext,
  ) => Promise<string>;
  /** 可选辅助能力：同一传输实现上的向量化。 */
  readonly embed?: (
    request: EmbeddingTransportRequest,
    context: TransportContext,
  ) => Promise<readonly (readonly number[])[]>;
  /** 可选目录能力；没有它时宿主明确降级为手动添加。 */
  readonly listModels?: (context: TransportContext) => Promise<readonly ModelCatalogEntry[]>;
}

/** 宿主可见事件的出口。用协议层已有的事件词汇，不另造一套。 */
export type ModelEventSink = (event: AgentEvent) => void;

/** 遥测出口。**只接收已成事实的字段**，不参与任何判定（与沙箱遥测同规矩）。 */
export type ModelTelemetrySink = (fields: Readonly<Record<string, string | number>>) => void;

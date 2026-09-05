/**
 * 会话压缩的**操作**那一半：持锁、生成摘要、写替换事件。
 *
 * 投影那一半在同包的 `events.ts` 里（`projectCompactionSummary`），本模块不碰它——
 * 压缩之所以是"替换而非另存一份裁剪过的历史"，靠的正是那条 `replace` 规则。
 * 事件**类型**仍然是 core 的（已冻进 v1），搬过来的是发它的代码与投影它的规则。
 *
 * 三条形状上的决定，都是为了不违反 design §7：
 *
 *  1. **摘要进入模型历史的全部文本都写在事件里**，包括说明性前缀。投影函数一个字都
 *     不拼——拼进去的那段就是"模型可见却未被记录"的内容，不变量当场破功，而且是
 *     那种不会报错的破功。
 *  2. **生成摘要的那次调用直接走 `ModelClient` 接缝**，不经过循环、不认识事件总线。
 *     这是"它自己不会再触发一次压缩"的**结构**保证：触发策略挂在 `agent.pre-step`
 *     上，而本模块压根没有通往那里的路径。靠一个 `isCompacting` 布尔标志的实现，
 *     只要有人新开一条调用路径忘了设它，就会在上限附近递归压缩。
 *     锁是第二道保证：真有人绕回来，未闭合的锁会把嵌套的那次压缩挡在门外。
 *  3. **写入顺序：开始标记 → 摘要 → 结束标记**，三次独立追加。合成一批就没有
 *     "中断可检测"这回事了；反过来先写结束标记，则会在崩溃时留下一条谎报完成的记录。
 */
import {
  deriveMessages,
  type ModelClient,
  type ModelHistory,
  type ModelMessage,
  type SessionEvent,
  type SessionLog,
  type StoredRecord,
} from '@topos/core';

import { resolveMaskBoundary } from './boundary.js';
import { scanCompactionLocks, type OpenCompaction } from './lock.js';

/**
 * 摘要在模型历史里的说明性前缀。
 *
 * 它**必须**随摘要一起写进事件（见文件头第 1 条）。留成常量只是给了一个缺省值，
 * 而不是给投影一个可以去读的地方。
 */
export const COMPACTION_SUMMARY_PREFIX =
  '[以下是此前对话的摘要。被摘要覆盖的原始消息已从上下文中移除，这段文字即你能看到的全部早期历史。]\n\n';

/**
 * 缺省的生成指令。**领域无关**：它只描述"一段对话历史"该怎么被压缩，
 * 不含任何关于任务领域的假设；宿主要换成自己的措辞，传 `instruction` 即可。
 */
export const DEFAULT_COMPACTION_INSTRUCTION =
  '请把以上对话压缩成一份摘要，它将取代上述全部消息，成为你后续唯一能看到的早期历史。' +
  '必须保留：用户的目标与明确约束、已经做出的决定及其理由、已完成与未完成的步骤、' +
  '关键事实与标识符（路径、命令、参数、错误信息原文）、以及下一步待办。' +
  '不要复述寒暄，不要臆测没有发生过的事，也不要输出摘要以外的任何话。';

/** span 属性（design §13 的 `topos.*` 自加约定）。 */
export const CONTEXT_TELEMETRY_KEYS = [
  'topos.context.tokens_before',
  'topos.context.tokens_after',
  'topos.context.masked_through_seq',
  'topos.context.outcome',
] as const;

/** 遥测出口。**只接收已成事实的字段**，不参与任何判定（与沙箱、模型两处同规矩）。 */
export type ContextTelemetrySink = (fields: Readonly<Record<string, string | number>>) => void;

export type CompactionRejectionCode =
  /** 当前生命周期里已经有一次压缩在进行。 */
  | 'lock.in-flight'
  /** 上一个生命周期留下的孤儿锁，须先回收（`reapOrphanCompactions`）。 */
  | 'lock.orphan'
  /** 遮蔽范围里没有任何可压缩的消息。 */
  | 'range.empty';

export type CompactionFailureCode =
  /** 模型调用抛错。 */
  | 'summary.call-failed'
  /** 模型回了一段空白摘要。 */
  | 'summary.empty';

export type CompactionResult =
  | {
      readonly status: 'completed';
      readonly compactionId: string;
      /** 实际遮蔽到的日志序号。 */
      readonly maskedThroughSeq: number;
      readonly summarySeq: number;
      readonly tokensBefore: number;
      readonly tokensAfter: number;
    }
  | {
      readonly status: 'rejected';
      readonly code: CompactionRejectionCode;
      readonly message: string;
    }
  | {
      readonly status: 'failed';
      readonly compactionId: string;
      readonly code: CompactionFailureCode;
      readonly message: string;
    };

export interface CompactSessionOptions {
  readonly thinking?: import('@topos/core/thinking').ThinkingRequest | undefined;
  readonly log: SessionLog;
  /** 模型接缝。压缩只认这个接口——它没有第二条通往端点的路。 */
  readonly llm: ModelClient;
  readonly model: string;
  /** 当前运行时生命周期标识（一次进程/运行时实例一个），用于判定孤儿锁。 */
  readonly lifecycleId: string;
  /** 候选遮蔽序号。实际遮蔽到哪由配对规则决定（见 `boundary.ts`）。 */
  readonly candidateSeq: number;
  /**
   * 生成摘要时读取受限槽位所使用的当前运行受众。
   *
   * 它只决定本次摘要调用能读取什么，不决定摘要自身的寿命：摘要替换的是会话历史，
   * 因此落盘的 `compaction.summary` 必须对该会话的后续运行持续可见。
   */
  readonly audience?: Readonly<Record<string, string>> | undefined;
  readonly instruction?: string | undefined;
  readonly summaryPrefix?: string | undefined;
  readonly maxOutputTokens?: number | undefined;
  /**
   * token 估算。缺省是一个粗糙的字符折算——**它只是为了让遥测不至于空着**；
   * 真正的估算器（`context/estimate.ts`）应当在装配期注入进来。
   */
  readonly estimateTokens?: ((history: ModelHistory) => number) | undefined;
  readonly telemetry?: ContextTelemetrySink | undefined;
  readonly newCompactionId?: (() => string) | undefined;
  readonly signal?: AbortSignal | undefined;
}

/**
 * 指令消息在投影里占的序号。
 *
 * 取 `MAX_SAFE_INTEGER` 是为了让它**一眼可辨不是日志里的记录**：这条记录不写日志
 * （写了就会污染会话历史，而且压缩失败时还撤不回来），它的内容原样存在
 * `compaction.started.instruction` 里，因此那次调用的输入仍然可以从日志逐字重建。
 */
const INSTRUCTION_SEQ = Number.MAX_SAFE_INTEGER;

/** 缺省估算：按字符折算，四字符一 token。附件块没有文本可数，故不计入。 */
function approximateTokens(history: ModelHistory): number {
  let chars = 0;
  for (const message of history.messages) {
    for (const block of message.content) {
      if (block.kind === 'text') {
        chars += block.text.length;
      } else if (block.kind === 'tool_result') {
        chars += block.output.length;
      } else if (block.kind === 'tool_use') {
        chars += block.name.length + JSON.stringify(block.input ?? null).length;
      }
    }
  }
  return Math.ceil(chars / 4);
}

function defaultCompactionId(): string {
  return `cmp-${globalThis.crypto.randomUUID().replaceAll('-', '')}`;
}

function rejectionOf(lock: OpenCompaction): CompactionResult {
  return lock.orphan
    ? {
        status: 'rejected',
        code: 'lock.orphan',
        message:
          `会话 ${lock.compactionId} 处的压缩由生命周期 ${lock.lifecycleId} 发起且从未闭合，` +
          `摘要${lock.summaryWritten ? '已' : '未'}落盘。先回收该孤儿锁再压缩。`,
      }
    : {
        status: 'rejected',
        code: 'lock.in-flight',
        message: `本生命周期已有一次压缩（${lock.compactionId}）在进行且尚未闭合。`,
      };
}

/**
 * 把被遮蔽区间的投影 + 指令拼成这次生成调用的消息序列。
 *
 * 历史消息**只能来自投影**：`ModelMessage` 带着包外造不出来的出身戳，本模块既拿不到
 * 也不该拿到铸戳的能力（`mintMessage` 只在投影里调用）。指令因此也走同一条路——
 * 把它当成一条不落盘的记录交给投影函数，而不是在这里手搓一个消息对象。
 */
function promptMessages(
  options: CompactSessionOptions,
  records: readonly StoredRecord<SessionEvent>[],
  throughSeq: number,
  instruction: string,
): readonly ModelMessage[] {
  const masked = records.filter((record) => record.seq <= throughSeq);
  const withInstruction: readonly StoredRecord<SessionEvent>[] = [
    ...masked,
    { seq: INSTRUCTION_SEQ, value: { type: 'user.message', text: instruction } },
  ];
  return deriveMessages(
    options.log.sessionId,
    withInstruction,
    options.audience === undefined ? {} : { audience: options.audience },
  ).messages;
}

function projectedHistory(
  sessionId: string,
  records: readonly StoredRecord<SessionEvent>[],
  audience: Readonly<Record<string, string>> | undefined,
): ModelHistory {
  return deriveMessages(sessionId, records, audience === undefined ? {} : { audience });
}

function compactionSummaryEvent(summary: string, replacesThroughSeq: number): SessionEvent {
  return {
    type: 'compaction.summary',
    summary,
    replacesThroughSeq,
  };
}

function report(
  sink: ContextTelemetrySink | undefined,
  fields: Record<string, string | number>,
): void {
  if (sink === undefined) {
    return;
  }
  try {
    sink(fields);
  } catch {
    // 观测是附加品：遥测后端挂了不该把一次本来已经做完的压缩也带下水。
  }
}

interface FailureInput {
  readonly log: SessionLog;
  readonly compactionId: string;
  readonly code: CompactionFailureCode;
  readonly message: string;
  readonly throughSeq: number;
  readonly tokensBefore: number;
  readonly telemetry: ContextTelemetrySink | undefined;
}

/**
 * 生成失败的收场：**闭合锁并如实记为 `failed`**。
 *
 * 为什么不把锁悬着——悬着的锁与"进程死在压缩中间"长得一模一样，而这两件事的处置
 * 完全不同：前者本进程还活着、知道发生了什么、下一轮可以照常再试；后者只能靠回收。
 * 把已知的失败记成未知的中断，是在给运维制造一次假事故。
 *
 * 注意这条路径**只在生成失败时走**。写入失败不走：store 刚证明自己写不了，
 * 再写只会得到第二次失败，或者更糟——一条不可信的记录。
 */
async function finishFailed(input: FailureInput): Promise<CompactionResult> {
  await input.log.append([
    {
      type: 'compaction.finished',
      compactionId: input.compactionId,
      outcome: 'failed',
      reason: input.message,
    },
  ]);
  report(input.telemetry, {
    'topos.context.tokens_before': input.tokensBefore,
    // 失败即历史一条没动，前后估算必然相等——写成相等而不是省略，是为了让
    // "压缩没省下任何东西"这件事在遥测里能被直接看出来。
    'topos.context.tokens_after': input.tokensBefore,
    'topos.context.masked_through_seq': input.throughSeq,
    'topos.context.outcome': `failed:${input.code}`,
  });
  return {
    status: 'failed',
    compactionId: input.compactionId,
    code: input.code,
    message: input.message,
  };
}

/**
 * 压缩一段会话：把 `candidateSeq` 及其之前派生出的消息换成一条摘要。
 *
 * @returns 三态结果。**不抛业务错误**——压缩失败不该终止一次本来能继续的运行
 *   （触发策略据此降级为通知）。写入失败会原样抛出：那时日志本身已经不可信。
 */
export async function compactSession(options: CompactSessionOptions): Promise<CompactionResult> {
  const { log, lifecycleId } = options;
  const records = await log.records();

  const open = scanCompactionLocks(records, lifecycleId);
  const blocking = open[0];
  if (blocking !== undefined) {
    return rejectionOf(blocking);
  }

  const throughSeq = resolveMaskBoundary(records, options.candidateSeq);
  const instruction = options.instruction ?? DEFAULT_COMPACTION_INSTRUCTION;
  const messages = promptMessages(options, records, throughSeq, instruction);
  // 指令那条不算数；系统提示词也不算——它不在被遮蔽的消息序列里（`derive.ts` 单独存放）。
  const maskedCount = messages.filter(
    (message) => message.role !== 'system' && message.origin.seq !== INSTRUCTION_SEQ,
  ).length;
  if (maskedCount === 0) {
    return {
      status: 'rejected',
      code: 'range.empty',
      message: `序号 ${options.candidateSeq}（实际 ${throughSeq}）之前没有可压缩的消息。`,
    };
  }

  const compactionId = (options.newCompactionId ?? defaultCompactionId)();
  const estimate = options.estimateTokens ?? approximateTokens;
  const tokensBefore = estimate(projectedHistory(log.sessionId, records, options.audience));

  await log.append([
    {
      type: 'compaction.started',
      compactionId,
      lifecycleId,
      candidateSeq: options.candidateSeq,
      throughSeq,
      instruction,
      ...(options.audience === undefined ? {} : { audience: options.audience }),
    },
  ]);

  const failureBase = {
    log,
    compactionId,
    throughSeq,
    tokensBefore,
    telemetry: options.telemetry,
  };

  let text: string;
  try {
    const outcome = await options.llm.call(
      {
        model: options.model,
        ...(options.thinking === undefined ? {} : { thinking: options.thinking }),
        messages,
        ...(options.maxOutputTokens === undefined
          ? {}
          : { maxOutputTokens: options.maxOutputTokens }),
      },
      { signal: options.signal },
    );
    text = outcome.result.text.trim();
  } catch (error) {
    return finishFailed({
      ...failureBase,
      code: 'summary.call-failed',
      message: `生成摘要的模型调用失败：${error instanceof Error ? error.message : String(error)}`,
    });
  }

  if (text === '') {
    // 拿一段空白顶掉整段历史，等于把这段历史从模型眼里删了——那不是压缩，是丢失。
    return finishFailed({
      ...failureBase,
      code: 'summary.empty',
      message: '模型返回了空摘要，本次压缩放弃。',
    });
  }

  const summary = `${options.summaryPrefix ?? COMPACTION_SUMMARY_PREFIX}${text}`;
  const written = await log.append([compactionSummaryEvent(summary, throughSeq)]);
  // 结束标记**最后**写：崩在这一行之前，留下的是"有摘要、无结束标记"的未闭合锁，
  // 而不是一条声称压缩已完成的记录。
  await log.append([
    {
      type: 'compaction.finished',
      compactionId,
      outcome: 'completed',
      summarySeq: written.from,
    },
  ]);

  const tokensAfter = estimate(
    projectedHistory(log.sessionId, await log.records(), options.audience),
  );
  report(options.telemetry, {
    'topos.context.tokens_before': tokensBefore,
    'topos.context.tokens_after': tokensAfter,
    'topos.context.masked_through_seq': throughSeq,
    'topos.context.outcome': 'completed',
  });

  return {
    status: 'completed',
    compactionId,
    maskedThroughSeq: throughSeq,
    summarySeq: written.from,
    tokensBefore,
    tokensAfter,
  };
}

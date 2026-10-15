/**
 * 压缩的三条会话事件：**写成什么样、读回来是什么、诊断页上怎么说**，全在这一处。
 *
 * ## 三条事件，只有一条模型可见
 *
 * 本包发三种会话事件：开始标记 / 摘要 / 结束标记。头尾两条是**锁**（记账事实，日志里有、
 * 模型看不到，这是允许的方向）。只有摘要那一条进模型历史。
 *
 * ## 判定写在事件里，不在投影时现算（design §23.3）
 *
 * 三条都是插件命名空间的扩展事件（`plugin.<pluginKey>.<local>`，类型只由
 * `pluginEventType` 生成），**模型判定与展示判定在写入那一刻内联封存**：
 *
 *  - 摘要：`modelProjection` 是一条 `replace`，正文（含说明性前缀）原样写在事件里——
 *    「模型可见即已记录」，投影端一个字都不拼；平台的 `maskBoundaryOf` / 派生重绑
 *    只认这条通用 `replace`，不认识压缩；
 *  - 开始与结束标记：`modelProjection: none`。
 *  - 三条的 `uiPresentation` 都是 `none`：转录里不出卡片（运行时的进度由同包的
 *    提示行说），诊断页的结构化条目由本包在线投影成通用 `presented`；本包停用时
 *    平台降为通用条目，不丢行。
 *
 * 平台因此**不再持有任何压缩事件类型**：要改写形状，只改这一个文件。
 */
import type { SessionEvent } from '@topos/core';
import type { ReplayEntryContent } from '@topos/core/observability';
import { pluginEventType } from '@topos/plugin-node-api';

/** 本包的插件标识（与 `package.json` 的 `name` 一致，由用例核对）。 */
export const CONTEXT_PLUGIN_ID = '@topos/plugin-context';

export const COMPACTION_STARTED_EVENT = pluginEventType(CONTEXT_PLUGIN_ID, 'compaction-started');
export const COMPACTION_SUMMARY_EVENT = pluginEventType(CONTEXT_PLUGIN_ID, 'compaction-summary');
export const COMPACTION_FINISHED_EVENT = pluginEventType(CONTEXT_PLUGIN_ID, 'compaction-finished');

/**
 * 一次压缩的收场。
 *
 * - `completed`：摘要已落盘，遮蔽生效；
 * - `failed`：摘要**没能生成**（模型调用失败或回了空摘要）。这是本进程已知的事实，
 *   因此如实记下来，而不是把锁悬着——悬着的锁与「进程死在压缩中间」无从区分；
 * - `abandoned`：孤儿锁被回收。日志删不掉，所以"处理孤儿锁"只能是补一条写明原因的
 *   结束标记；悄悄当它不存在等于把事故现场抹掉。
 */
export const COMPACTION_OUTCOMES = ['completed', 'failed', 'abandoned'] as const;
export type CompactionOutcome = (typeof COMPACTION_OUTCOMES)[number];

type Audience = Readonly<Record<string, string>>;

/**
 * 开始标记（锁的前半）。
 *
 * `lifecycleId` 是**发起方的运行时生命周期标识**：同一生命周期的未闭合锁意味着压缩正在
 * 进行，别的生命周期留下的未闭合锁是孤儿（`lock.ts`）。`instruction` 是生成摘要时发给模型
 * 的指令原文——留它是为了让那次调用的输入**可从日志逐字重建**。
 */
export interface CompactionStarted {
  readonly compactionId: string;
  readonly lifecycleId: string;
  /** 调用方给出的候选遮蔽序号。与 `throughSeq` 不同即说明边界被推移过。 */
  readonly candidateSeq: number;
  /** 实际遮蔽到的日志序号（已按工具调用与结果的配对推移）。 */
  readonly throughSeq: number;
  readonly instruction: string;
  /** 生成调用使用的受众；与 instruction 一起保证调用输入可以从日志精确重建。 */
  readonly audience?: Audience;
}

/**
 * 结束标记（锁的后半）。**必须最后写入**：先写它再写摘要的实现，会在两次写入之间的
 * 崩溃里留下一条声称压缩已完成、却没有摘要的记录。
 */
export interface CompactionFinished {
  readonly compactionId: string;
  readonly outcome: CompactionOutcome;
  /** 非 `completed` 时的原因原文。 */
  readonly reason?: string;
  /** `completed` 时摘要事件所在的序号。 */
  readonly summarySeq?: number;
}

/** 摘要：它**顶掉** `replacesThroughSeq` 及之前派生出的全部消息。 */
export interface CompactionSummary {
  readonly text: string;
  readonly replacesThroughSeq: number;
  readonly audience?: Audience;
}

const NONE = { version: 1, kind: 'none' } as const;

export function compactionStartedEvent(input: CompactionStarted): SessionEvent {
  return {
    type: 'extension',
    extType: COMPACTION_STARTED_EVENT,
    payload: { ...input },
    modelProjection: NONE,
    uiPresentation: NONE,
  };
}

export function compactionFinishedEvent(input: CompactionFinished): SessionEvent {
  return {
    type: 'extension',
    extType: COMPACTION_FINISHED_EVENT,
    payload: { ...input },
    modelProjection: NONE,
    uiPresentation: NONE,
  };
}

/**
 * 摘要事件：**载荷为空**，替换边界、受众与正文只住在内联的 `replace` 里。
 *
 * 不在载荷里再抄一份边界：派生会话时平台只重绑通用 `replace` 的边界，载荷里的那份
 * 序号会悄悄指向父会话——两份答案，其中一份是错的。说明性前缀已在 `text` 里（见
 * `compact.ts`），这里一个字都不拼。
 */
export function compactionSummaryEvent(input: CompactionSummary): SessionEvent {
  return {
    type: 'extension',
    extType: COMPACTION_SUMMARY_EVENT,
    payload: {},
    modelProjection: {
      version: 1,
      kind: 'operation',
      operation: {
        kind: 'replace',
        role: 'user',
        replacesThroughSeq: input.replacesThroughSeq,
        ...(input.audience === undefined ? {} : { audience: input.audience }),
        content: [{ kind: 'text', text: input.text }],
      },
    },
    uiPresentation: NONE,
  };
}

type Raw = Readonly<Record<string, unknown>>;

function payloadOf(event: SessionEvent, extType: string): Raw | undefined {
  return event.type === 'extension' && event.extType === extType ? event.payload : undefined;
}

function audienceOf(value: unknown): Audience | undefined | null {
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  return Object.values(value).every((one) => typeof one === 'string') ? (value as Audience) : null;
}

const isCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/** 读回开始标记。形状不对即 `undefined`——锁扫描与诊断都不该被一条坏记录带偏。 */
export function compactionStartedOf(event: SessionEvent): CompactionStarted | undefined {
  const raw = payloadOf(event, COMPACTION_STARTED_EVENT);
  const audience = audienceOf(raw?.audience);
  if (
    raw === undefined ||
    audience === null ||
    typeof raw.compactionId !== 'string' ||
    typeof raw.lifecycleId !== 'string' ||
    !isCount(raw.candidateSeq) ||
    !isCount(raw.throughSeq) ||
    typeof raw.instruction !== 'string'
  ) {
    return undefined;
  }
  return {
    compactionId: raw.compactionId,
    lifecycleId: raw.lifecycleId,
    candidateSeq: raw.candidateSeq,
    throughSeq: raw.throughSeq,
    instruction: raw.instruction,
    ...(audience === undefined ? {} : { audience }),
  };
}

export function compactionFinishedOf(event: SessionEvent): CompactionFinished | undefined {
  const raw = payloadOf(event, COMPACTION_FINISHED_EVENT);
  if (
    raw === undefined ||
    typeof raw.compactionId !== 'string' ||
    !(COMPACTION_OUTCOMES as readonly unknown[]).includes(raw.outcome) ||
    (raw.reason !== undefined && typeof raw.reason !== 'string') ||
    (raw.summarySeq !== undefined && !isCount(raw.summarySeq))
  ) {
    return undefined;
  }
  return {
    compactionId: raw.compactionId,
    outcome: raw.outcome as CompactionOutcome,
    ...(raw.reason === undefined ? {} : { reason: raw.reason as string }),
    ...(raw.summarySeq === undefined ? {} : { summarySeq: raw.summarySeq as number }),
  };
}

/** 读回摘要：只认内联的那条 `replace`，与平台派生模型历史读的是同一份字节。 */
export function compactionSummaryOf(event: SessionEvent): CompactionSummary | undefined {
  if (event.type !== 'extension' || event.extType !== COMPACTION_SUMMARY_EVENT) {
    return undefined;
  }
  const projection = event.modelProjection;
  if (projection?.kind !== 'operation' || projection.operation.kind !== 'replace') {
    return undefined;
  }
  const operation = projection.operation;
  const text = operation.content
    .flatMap((block) => (block.kind === 'text' ? [block.text] : []))
    .join('');
  return {
    text,
    replacesThroughSeq: operation.replacesThroughSeq,
    ...(operation.audience === undefined ? {} : { audience: operation.audience }),
  };
}

// ── 诊断页：通用 `presented` 条目 ──────────────────────────────────────────

/** 诊断页一行说明的长度上限，与平台 `presented` 的摘要上限一致。 */
const LINE_LIMIT = 96;

/** 取首行、去首尾空白，超过上限截断并以 `…` 收尾（结果至多 96 字）。 */
export function oneLine(text: string, limit = LINE_LIMIT): string {
  const line = text.split('\n')[0]?.trim() ?? '';
  return line.length <= limit ? line : `${line.slice(0, Math.max(limit - 1, 0))}…`;
}

const SUMMARY_TAG = '压缩摘要';
const LOCK_TAG = '压缩过程';

const OUTCOME_LABELS: Readonly<Record<CompactionOutcome, string>> = {
  completed: '完成',
  failed: '失败',
  // 上一个运行时实例死在压缩中间，留下一把没人来闭合的锁，本次把它收了。
  abandoned: '残留的压缩锁已回收',
};

type PresentedDisplay = Extract<ReplayEntryContent, { kind: 'presented' }>['display'];

function presented(event: SessionEvent, display: PresentedDisplay): ReplayEntryContent {
  return {
    kind: 'presented',
    eventType: 'extension',
    ...(event.type === 'extension' ? { extType: event.extType } : {}),
    // 平台按注册者覆盖这一格（插件自报无效），这里只是让形状完整。
    owner: CONTEXT_PLUGIN_ID,
    display,
  };
}

/**
 * 摘要：说明一行是「取代了第 N 条之前的对话 · 摘要首行」，展开区是完整正文——
 * 被折叠掉的那段对话此后只在这里读得到。
 */
export function compactionSummaryReplayEntry(event: SessionEvent): ReplayEntryContent | undefined {
  const summary = compactionSummaryOf(event);
  if (summary === undefined) {
    return undefined;
  }
  const line = oneLine(summary.text);
  return presented(event, {
    tag: SUMMARY_TAG,
    title: `取代了第 ${summary.replacesThroughSeq} 条之前的对话`,
    ...(line === '' ? {} : { summary: line }),
    ...(summary.text === '' ? {} : { blocks: [{ kind: 'text', text: summary.text }] }),
  });
}

/**
 * 开始标记。**候选序号与实际序号不同就摆出来**：那说明遮蔽边界被往回推过（为了不切断
 * 一对工具调用与结果），而"为什么少压了两条"在事后只能从这两个数的差看出来。
 */
export function compactionStartedReplayEntry(event: SessionEvent): ReplayEntryContent | undefined {
  const started = compactionStartedOf(event);
  if (started === undefined) {
    return undefined;
  }
  const moved =
    started.candidateSeq === started.throughSeq
      ? ''
      : `（原定第 ${started.candidateSeq} 条，为不切断工具调用而回退）`;
  return presented(event, {
    tag: LOCK_TAG,
    title: '开始',
    summary: `折叠第 ${started.throughSeq} 条及之前的对话${moved}`,
  });
}

export function compactionFinishedReplayEntry(event: SessionEvent): ReplayEntryContent | undefined {
  const finished = compactionFinishedOf(event);
  if (finished === undefined) {
    return undefined;
  }
  const reason = finished.reason === undefined ? '' : oneLine(finished.reason);
  return presented(event, {
    tag: LOCK_TAG,
    title: '结束',
    summary: OUTCOME_LABELS[finished.outcome],
    ...(reason === '' ? {} : { state: reason }),
  });
}

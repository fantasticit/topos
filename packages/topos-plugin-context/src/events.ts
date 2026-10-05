/**
 * 压缩摘要的**投影规则**——上下文这一块唯一一条模型可见的会话事件。
 *
 * ## 三条事件，只有一条模型可见
 *
 * 本包发三种会话事件：`compaction.started` / `compaction.summary` / `compaction.finished`。
 * 头尾两条是**锁**（记账事实，日志里有、模型看不到，这是允许的方向），因此它们没有
 * 投影规则也不该有。只有摘要那一条进模型历史，规则就在下面这一个函数里。
 *
 * ## 类型留在 core，规则搬到这里
 *
 * 三种事件的类型定义仍然是 `@topos/core` 的：它们**已经冻进 v1、已经写进历史会话
 * 日志**，CLI 的脱敏表按 `'compaction.started'` 这类字面量逐字段登记，改名就是一次
 * 线上契约变更（协调裁决二）。搬走的是**发它们的代码**（`compact.ts`）与**投影摘要的
 * 那条规则**（本文件）——core 因此不再持有任何一条"压缩怎么改写模型历史"的知识。
 *
 * ## 它是全仓唯一一条 `replace` 投影
 *
 * `replace` 顶掉 `replacesThroughSeq` 及之前派生出的全部消息，并**站在它们的位置上**。
 * core 的 `maskBoundaryOf` 正是靠这个形态回答"日志遮蔽到哪了"，于是做幂等注入的
 * 那几块能力（记忆、工作项视图）**不必认识压缩**——它们问的是投影形态，不是事件名。
 */
import type { CompactionSummaryEvent, SessionEvent } from '@topos/core';
import type { Projection } from '@topos/core/extension';
import type { ReplayEntryContent } from '@topos/core/observability';

/** 投影键 = 事件类型名。 */
export const COMPACTION_SUMMARY_EVENT = 'compaction.summary';
export const COMPACTION_STARTED_EVENT = 'compaction.started';
export const COMPACTION_FINISHED_EVENT = 'compaction.finished';

/**
 * 投影规则：**一次搬运，不拼任何东西**（`topos-pluggable-core` D3）。
 *
 * 说明性前缀（`COMPACTION_SUMMARY_PREFIX`）在 `compactSession` 里就已经拼进
 * `summary` 并落了盘；在这里拼上去的话，那段前缀就是模型看得见却没被记录的内容。
 * 机检判据是 core 转出的 `fabricatedStrings`，用例在 `test/events.test.ts`。
 */
export function projectCompactionSummary(event: CompactionSummaryEvent): Projection {
  return {
    kind: 'replace',
    role: 'user',
    replacesThroughSeq: event.replacesThroughSeq,
    ...(event.audience === undefined ? {} : { audience: event.audience }),
    content: [{ kind: 'text', text: event.summary }],
  };
}

/** 观察面沿用现有闭合条目形状；字段解释只存在于 Context owner。 */
export function compactionSummaryReplayEntry(event: CompactionSummaryEvent): ReplayEntryContent {
  return {
    kind: 'compaction-summary',
    text: event.summary,
    replacesThroughSeq: event.replacesThroughSeq,
    ...(event.audience === undefined ? {} : { audience: event.audience }),
  };
}

export function compactionStartedReplayEntry(
  event: Extract<SessionEvent, { readonly type: 'compaction.started' }>,
): ReplayEntryContent {
  return {
    kind: 'compaction-lock',
    phase: 'started',
    compactionId: event.compactionId,
    throughSeq: event.throughSeq,
    candidateSeq: event.candidateSeq,
    instruction: event.instruction,
    ...(event.audience === undefined ? {} : { audience: event.audience }),
  };
}

export function compactionFinishedReplayEntry(
  event: Extract<SessionEvent, { readonly type: 'compaction.finished' }>,
): ReplayEntryContent {
  return {
    kind: 'compaction-lock',
    phase: 'finished',
    compactionId: event.compactionId,
    outcome: event.outcome,
    ...(event.reason === undefined ? {} : { reason: event.reason }),
    ...(event.summarySeq === undefined ? {} : { summarySeq: event.summarySeq }),
  };
}

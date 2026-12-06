/**
 * **把会话日志投影成协议事件。**
 *
 * 会话日志里没有协议帧，只有会话事实（谁说了什么、哪个工具返回了什么）。重放因此是
 * 一次**投影**，不是回放录像。这条区别必须写在输出里而不是只写在注释里：`replayEvents`
 * **不报**原运行成没成，它只报"重放本身完成了"。悄悄报一个 `ok`，等于凭空造出一条
 * 不存在的事实。
 *
 * **这条理由已经换过一次。** 从前它是「日志根本不记录运行结局，所以答不出来」；
 * 协议 14 的 `run.settled` 落地之后，日志**开始记录结局了**（`status` / `usage` /
 * `errorCode` / `interruptedBy` 全在里面，`observability/replay.ts` 读的正是它）。
 * 于是「答不出来」不再成立，但**行为一个字节都没改**，因为该不该改是另一件事：
 *
 *  - 这一层的输出是 `AgentEvent` 流，喂的是转录界面。要报原运行的结局，就得决定
 *    「重放完成」与「原运行失败」这两条终态怎么共存——那是投影语义的改动，不是
 *    顺手补一个字段；
 *  - 老日志里**没有** `run.settled`，改完之后同一份界面会在有无结局之间跳；
 *  - 真正要看结局的消费者已经有正路了（`@topos/core/observability` 的
 *    `foldSessionReplay` / `inspectRun`），它们从日志直接折，不经过这条投影。
 *
 * 换句话说：今天不报**不再是因为不知道，而是因为没人决定过要报**。
 *
 * 投影表逐条列在下面。它不是穷举协议的所有事件，而是穷举**日志里会出现的所有事件**：
 * 漏掉一种，那条历史就会在重放里凭空消失。
 *
 * **住在 core 而不是某个宿主里**：`topos replay` 和桌面端点开历史会话，做的是同一件
 * 事。各自实现一份的下场是两边对同一段历史给出不同的呈现，而分歧只会在用户同时用了
 * 两个宿主时才暴露。
 */
import { filterHistoryRecords } from './history-revision.js';
import { REPLAY_NOTICE_CODES, unknownAgentEvent } from '../protocol/events.js';
import type { AgentEvent } from '../protocol/events.js';
import {
  TOOL_PRESENTATION_COMPLETED_TYPE,
  TOOL_PRESENTATION_PENDING_TYPE,
  TOOL_PRESENTATION_RECEIPT_TYPE,
  toolPresentationReceiptEvent,
  toolPresentationReceiptOf,
} from '../protocol/tool-presentation.js';
import type { ApprovalDecision } from '../protocol/requests.js';
import type { StoredRecord } from '../store/types.js';

import { inspectPresentationMaterialization } from './presentation-materialization.js';
import type { SessionEvent, ToolCallRecord } from './types.js';
import {
  canonicalSessionEventDigest,
  inspectProjectionMaterialization,
} from './projection-materialization.js';
import { PRESENTATION_FIELD } from '../protocol/presentation.js';
import {
  runScopedReplayFrame,
  runScopedReplayFrameOf,
  type AgentEventsPresentationV1,
} from '../protocol/agent-events-presentation.js';

/** 一条会话事实投影成的协议事件。空数组表示"这条不呈现"。 */
function projectRecord(
  record: StoredRecord<SessionEvent>,
  approvals: ReadonlyMap<string, ApprovalDecision>,
): readonly AgentEvent[] {
  const event = record.value;
  const messageId = `log-${record.seq}`;
  switch (event.type) {
    case 'session.started':
      return [
        { type: 'run.started', runId: `replay-${event.sessionId}`, sessionId: event.sessionId },
      ];
    case 'user.message':
      return [
        {
          type: 'notice',
          level: 'info',
          code: REPLAY_NOTICE_CODES.user,
          message: event.text,
          ...(event.at === undefined ? {} : { at: event.at }),
          ...(event.delivery === 'steer' ? { delivery: 'steer' as const } : {}),
        },
      ];
    case 'assistant.message':
      return assistantEvents(event.text, event.toolCalls, messageId, event.reasoning);
    case 'tool.result':
      return [
        {
          type: 'tool.finished',
          callId: event.callId,
          kind: 'other',
          // 日志里本来就有工具名（`ToolResultEvent.name`），此前没投影出去，
          // 于是重放出来的每一行工具都只剩一个调用标识。协议把 `name` 定成必填
          // 之后，这个空洞在**类型层面**就补上了——产生方补齐必填字段是它该付的
          // 代价，前向兼容管的是消费者忽略未知字段，不豁免这一条。
          name: event.name,
          status: replayToolStatus(event, approvals),
          ...(event.isError === true
            ? {
                error: {
                  code: event.code ?? 'TOOL_FAILED',
                  message: event.output,
                  retryable: false,
                },
              }
            : {}),
        },
      ];
    case 'session.notice':
      return [
        {
          type: 'notice',
          level: event.level,
          message: event.message,
          ...(event.code === undefined ? {} : { code: event.code }),
        },
      ];
    case 'session.view-commit':
    case 'session.tool-output-receipts':
      return [];
    case 'run.settled':
      // 失败那一轮在重放里仍要有失败块（协议 15 起日志带完整错误）；其余收场照旧降级成提示。
      return event.status === 'error' && event.error !== undefined
        ? [{ type: 'error', error: event.error }]
        : [replayFallbackNotice(event.type)];
    case 'session.forked':
      return [
        {
          type: 'notice',
          level: 'info',
          code: REPLAY_NOTICE_CODES.forked,
          message: `派生自 ${event.parentSessionId} 的第 ${event.parentSeq} 条`,
        },
      ];
    default:
      // 系统提示词、上下文注入、压缩摘要：都是模型可见的输入，
      // 重放时降级成一条带码的提示——**不丢弃**，丢弃会让历史缺一块而毫无痕迹。
      return [replayFallbackNotice(event.type)];
  }
}

function replayFallbackNotice(type: string): AgentEvent {
  return { type: 'notice', level: 'info', code: `topos.replay.${type}`, message: type };
}

/** 拒绝记录留在会话事实链中，中央详细审计被清理也不影响重放。 */
function replayToolStatus(
  event: Extract<SessionEvent, { type: 'tool.result' }>,
  approvals: ReadonlyMap<string, ApprovalDecision>,
): 'ok' | 'error' | 'rejected' | 'cancelled' {
  if (event.isError !== true) {
    return 'ok';
  }
  const decision = event.approvalId === undefined ? undefined : approvals.get(event.approvalId);
  if (decision === 'cancelled') {
    return 'cancelled';
  }
  return decision === 'rejected' || decision === 'unavailable' ? 'rejected' : 'error';
}

function assistantEvents(
  text: string | undefined,
  toolCalls: readonly ToolCallRecord[] | undefined,
  messageId: string,
  reasoning?: string,
): readonly AgentEvent[] {
  const thought: readonly AgentEvent[] =
    reasoning === undefined || reasoning === ''
      ? []
      : [
          { type: 'message.delta', channel: 'reasoning', text: reasoning, messageId },
          { type: 'message.end', channel: 'reasoning', messageId },
        ];
  const said: readonly AgentEvent[] =
    text === undefined || text === ''
      ? []
      : [
          { type: 'message.delta', channel: 'answer', text, messageId },
          // 重放时**显式发结束信号**：一段已经落进日志的文本按定义不会再变，
          // 让消费者去推断等于把协议增补带来的确定性又丢回去。
          { type: 'message.end', channel: 'answer', messageId },
        ];
  const calls = (toolCalls ?? []).map((call): AgentEvent => ({
    type: 'tool.started',
    callId: call.callId,
    kind: 'other',
    name: call.name,
    ...(call.input === undefined ? {} : { input: call.input }),
  }));
  return [...thought, ...said, ...calls];
}

function materializationState(records: readonly StoredRecord<SessionEvent>[]): {
  readonly incompletePending: ReadonlySet<number>;
  readonly conflictedPending: ReadonlySet<number>;
  readonly verifiedReceiptSeqs: ReadonlySet<number>;
  readonly hiddenSources: ReadonlySet<number>;
} {
  const inspected = inspectPresentationMaterialization(records);
  const incompletePending = new Set(
    records.flatMap((record) =>
      record.value.type === 'extension' &&
      record.value.extType === TOOL_PRESENTATION_PENDING_TYPE &&
      !inspected.completed.has(record.seq) &&
      !inspected.conflictedPending.has(record.seq)
        ? [record.seq]
        : [],
    ),
  );
  return {
    incompletePending,
    conflictedPending: inspected.conflictedPending,
    verifiedReceiptSeqs: inspected.verifiedReceiptSeqs,
    hiddenSources: new Set(
      [...incompletePending, ...inspected.conflictedPending].map((pendingSeq) => pendingSeq - 1),
    ),
  };
}

export interface ReplayOptions {
  /**
   * 插件封存的 `agent-events` 怎么展开：`native`（缺省）原样展开私有帧，给认得它们的
   * 客户端；`portable` 有标准等价呈现就用它，给不认识私有帧的宿主（终端）。两种都只读
   * 日志里封存的字节，不回调任何在线投影器。
   */
  readonly agentEvents?: 'native' | 'portable';
  /** 桌面转录通过持久运行标识连接结算与产物。 */
  readonly preserveRunScope?: boolean;
  /**
   * 宿主自己的本地投影钩子（例如命令行插在运行边界上的临时标记）。只在事件没有封存
   * 展示判定时才问它；**不得**拿它回调插件的在线投影器——插件的展示一律在写入时封存。
   */
  readonly projectExtension?: (
    event: Extract<SessionEvent, { type: 'extension' }>,
    messageId: string,
  ) => readonly AgentEvent[] | undefined;
}

interface ReplayProjectionContext {
  readonly approvals: Map<string, ApprovalDecision>;
  readonly bySeq: ReadonlyMap<number, StoredRecord<SessionEvent>>;
  readonly incompletePending: ReadonlySet<number>;
  readonly conflictedPending: ReadonlySet<number>;
  readonly verifiedReceiptSeqs: ReadonlySet<number>;
  readonly hiddenSources: ReadonlySet<number>;
  readonly materialized: ReturnType<typeof inspectProjectionMaterialization>;
  readonly options: ReplayOptions;
}

function pendingReplayEvents(record: StoredRecord<SessionEvent>, ctx: ReplayProjectionContext) {
  if (ctx.conflictedPending.has(record.seq)) {
    return [
      {
        type: 'notice' as const,
        level: 'warn' as const,
        code: REPLAY_NOTICE_CODES.materializationConflict,
        message: '这条会话记录的展示物化数据互相冲突，已停止投影。',
      },
    ];
  }
  return ctx.incompletePending.has(record.seq)
    ? [
        {
          type: 'notice' as const,
          level: 'warn' as const,
          code: REPLAY_NOTICE_CODES.materializationPending,
          message: '这条会话记录仍在恢复展示信息，完成前不会显示或继续处理。',
        },
      ]
    : [];
}

function toolReceiptReplayEvents(
  record: StoredRecord<Extract<SessionEvent, { type: 'extension' }>>,
  ctx: ReplayProjectionContext,
): readonly AgentEvent[] {
  if (!ctx.verifiedReceiptSeqs.has(record.seq)) {
    return [];
  }
  const receipt = toolPresentationReceiptOf(record.value.payload);
  const target = receipt?.targetSeq === undefined ? undefined : ctx.bySeq.get(receipt.targetSeq);
  if (
    receipt === undefined ||
    receipt.targetDigest === undefined ||
    ctx.hiddenSources.has(receipt.targetSeq ?? -1) ||
    target?.value.type !== 'assistant.message' ||
    canonicalSessionEventDigest(target.value) !== receipt.targetDigest ||
    target.value.toolCalls?.some((call) => call.callId === receipt.callId) !== true
  ) {
    return [];
  }
  return [
    toolPresentationReceiptEvent({
      callId: receipt.callId,
      uiPresentation: receipt.uiPresentation,
      // owner 随已校验的持久回执回放：同 owner 吸收（U6）在回放里才对得上。
      ...(receipt.owner === undefined ? {} : { owner: receipt.owner }),
    }),
  ];
}

function persistentUiEvents(
  record: StoredRecord<Extract<SessionEvent, { type: 'extension' }>>,
  ctx: ReplayProjectionContext,
): readonly AgentEvent[] | undefined {
  const persistent = ctx.materialized.uiByTarget.get(record.seq);
  if (persistent?.kind === 'none') {
    return [];
  }
  if (persistent?.kind === 'descriptor') {
    return [
      unknownAgentEvent(record.value.extType, {
        type: record.value.extType,
        [PRESENTATION_FIELD]: persistent.descriptor,
      }),
    ];
  }
  if (persistent?.kind === 'surface-instance') {
    return [
      unknownAgentEvent(record.value.extType, {
        type: record.value.extType,
        [PRESENTATION_FIELD]: persistent,
      }),
    ];
  }
  if (persistent?.kind === 'agent-events') {
    // 只留作记录的那段（由别处承载）不进转录：刷新重连与重开会话同一个答案。
    return persistent.transcript === false ? [] : agentEventFrames(persistent, ctx.options);
  }
  return ctx.options.projectExtension?.(record.value, `log-${record.seq}`);
}

/** 封存的帧原样展开；带轮次标识时套一层中性包裹，让客户端把它们归入那一轮。 */
function agentEventFrames(
  presentation: AgentEventsPresentationV1,
  options: ReplayOptions,
): readonly AgentEvent[] {
  if (options.agentEvents === 'portable') {
    // 终端不分轮次、也不认包裹帧：有标准等价呈现就只给它，没有才退回原帧。
    return presentation.portable ?? presentation.events;
  }
  const runId = presentation.runId;
  return runId === undefined
    ? presentation.events
    : presentation.events.map((frame) => runScopedReplayFrame(frame, runId));
}

function extensionReplayEvents(
  record: StoredRecord<Extract<SessionEvent, { type: 'extension' }>>,
  ctx: ReplayProjectionContext,
): readonly AgentEvent[] | undefined {
  if (record.value.extType === TOOL_PRESENTATION_PENDING_TYPE) {
    return pendingReplayEvents(record, ctx);
  }
  if (record.value.extType === TOOL_PRESENTATION_COMPLETED_TYPE) {
    return [];
  }
  if (record.value.extType === TOOL_PRESENTATION_RECEIPT_TYPE) {
    return toolReceiptReplayEvents(record, ctx);
  }
  return persistentUiEvents(record, ctx);
}

function projectReplayRecord(
  record: StoredRecord<SessionEvent>,
  ctx: ReplayProjectionContext,
): readonly AgentEvent[] {
  if (ctx.hiddenSources.has(record.seq)) {
    return [];
  }
  if (record.value.type === 'extension') {
    const supplied = extensionReplayEvents(
      record as StoredRecord<Extract<SessionEvent, { type: 'extension' }>>,
      ctx,
    );
    if (supplied !== undefined) {
      return supplied;
    }
  }
  if (record.value.type === 'approval.resolved') {
    ctx.approvals.set(record.value.approvalId, record.value.decision);
  }
  return projectRecord(record, ctx.approvals);
}

/** 从封存的标准模型投影恢复轮次，不读取扩展私有载荷。 */
function extensionRunIdOf(event: Extract<SessionEvent, { type: 'extension' }>): string | undefined {
  const operation =
    event.modelProjection?.kind === 'operation' ? event.modelProjection.operation : undefined;
  return operation?.kind === 'slot' || operation?.kind === 'replace'
    ? operation.audience?.runId
    : undefined;
}

/**
 * 运行拦截器可在用户消息落盘前写入本轮的展示事件。用户消息的 `at` 是提交时刻，
 * 因而这段日志里的时间会倒退。只移动同时具备本轮标识与时间证据的展示事件；
 * 事实日志及模型投影仍保持原顺序。
 */
function transcriptOrderOf(
  records: readonly StoredRecord<SessionEvent>[],
  materialized: ReplayProjectionContext['materialized'],
): readonly StoredRecord<SessionEvent>[] {
  const deferred = new Map<number, StoredRecord<SessionEvent>[]>();
  const moved = new Set<number>();
  let segmentStart = 0;
  let runStart = -1;
  let activeRunId: string | undefined;
  for (let index = 0; index < records.length; index += 1) {
    const user = records[index]?.value;
    if (user?.type === 'run.model') {
      runStart = index;
      activeRunId = user.runId;
      continue;
    }
    if (user?.type !== 'user.message') {
      continue;
    }
    const userAt = user.at;
    if (typeof userAt === 'number' && Number.isFinite(userAt)) {
      for (
        let before = Math.max(segmentStart, runStart + 1);
        activeRunId !== undefined && runStart >= segmentStart && before < index;
        before += 1
      ) {
        const record = records[before];
        if (record === undefined) {
          continue;
        }
        const event = record.value;
        if (event.type !== 'extension') {
          continue;
        }
        const presentation = materialized.uiByTarget.get(record.seq);
        const ownerRunId = extensionRunIdOf(event);
        if (
          presentation?.kind !== 'descriptor' ||
          ownerRunId !== activeRunId ||
          typeof event.at !== 'number' ||
          event.at < userAt
        ) {
          continue;
        }
        moved.add(before);
        const entries = deferred.get(index) ?? [];
        entries.push(record);
        deferred.set(index, entries);
      }
    }
    segmentStart = index + 1;
  }
  return records.flatMap((record, index) =>
    moved.has(index) ? [] : [record, ...(deferred.get(index) ?? [])],
  );
}

/** 按日志中的运行边界补齐普通帧的归属，封存帧自带的归属优先。 */
function scopedProjection(
  records: readonly StoredRecord<SessionEvent>[],
  context: ReplayProjectionContext,
): readonly AgentEvent[] {
  let activeRunId: string | undefined;
  return records.flatMap((record) => {
    const event = record.value;
    if (event.type === 'run.model') {
      activeRunId = event.runId;
    }
    const owner = event.type === 'extension' ? extensionRunIdOf(event) : undefined;
    const runId = owner ?? activeRunId;
    const projected = projectReplayRecord(record, context);
    if (event.type === 'run.settled' && activeRunId === event.runId) {
      activeRunId = undefined;
    }
    if (runId === undefined || !context.options.preserveRunScope) {
      return projected;
    }
    return projected.map((frame) =>
      runScopedReplayFrameOf(frame) !== undefined ||
      (frame.type === 'notice' &&
        (frame.code === REPLAY_NOTICE_CODES.materializationConflict ||
          frame.code === REPLAY_NOTICE_CODES.materializationPending))
        ? frame
        : runScopedReplayFrame(frame, runId),
    );
  });
}

/** 把一整条会话日志投影成事件流。**末尾必有终态**，否则界面上永远没有收尾。 */
export function replayEvents(
  records: readonly StoredRecord<SessionEvent>[],
  options: ReplayOptions = {},
): readonly AgentEvent[] {
  records = filterHistoryRecords(records);
  const approvals = new Map<string, ApprovalDecision>();
  const bySeq = new Map(records.map((record) => [record.seq, record] as const));
  const { incompletePending, conflictedPending, verifiedReceiptSeqs, hiddenSources } =
    materializationState(records);
  const materialized = inspectProjectionMaterialization(records);
  const context: ReplayProjectionContext = {
    approvals,
    bySeq,
    incompletePending,
    conflictedPending,
    verifiedReceiptSeqs,
    hiddenSources,
    materialized,
    options,
  };
  const projected = scopedProjection(transcriptOrderOf(records, materialized), context);
  return [
    ...projected,
    {
      type: 'notice',
      level: 'warn',
      code: REPLAY_NOTICE_CODES.outcomeUnknown,
      message: '会话日志不记录运行结局：这里的收尾说的是重放本身，不是当时那次运行。',
    },
    {
      type: 'run.finished',
      status: 'ok',
      usage: {
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        turns: records.length,
        wallMs: 0,
      },
    },
  ];
}

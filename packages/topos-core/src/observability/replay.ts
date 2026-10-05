/**
 * 把一条会话日志摊成**它的每一次运行**（`topos-observability` design D3 / D6 / D8）。
 *
 * ## 主分组是运行
 *
 * 三个概念别混：**会话**是一条对话、一份日志；**运行**是「用户发一句话 → agent 跑到底」，
 * `run.model` 起、`run.settled` 收；**轮次**是一次运行内部的循环步（`topos.turn.started`
 * 编号 0,1,2…）。日常说的「一轮对话」对应的是**运行**，所以主分组是它，轮次只作为
 * 块里的「几步」显示。
 *
 * ## 分段不在这里
 *
 * 「哪些事件属于这次运行」只有 `segments.ts` 一个答案，本模块**复用它**：
 * `segmentsOf` 划段、`scanSegment` 扫段。两处各写一遍分段正是本 change 一直在防的事
 * （上一轮刚为此删掉一个模块）。本模块只多做两件段落之外的事：
 *
 *  1. 把 `run.model` **之前**那道缝并进它引发的那次运行（见 `SessionReplayRun` 的注释）；
 *  2. 把没被任何段覆盖的尾巴单独成块，好让老日志与只有后半截的日志也显示得出来。
 *
 * ## 零 IO
 *
 * 子会话一律不读，因此这里的 token 是**自己烧的**那一份。「含派出去的」是
 * `run.inspect` 的活（design D4），它有宿主替它把子日志读上来。
 */
import type { RunStatus, Usage } from '../protocol/events.js';
import type { ExtensionEvent, SessionEvent } from '../session/types.js';
import type { StoredRecord } from '../store/types.js';

import {
  isTurnBoundaryNotice,
  overlapsIn,
  scanSegment,
  segmentsOf,
  toolOutputFieldsOf,
  type Segment,
} from './segments.js';
import { addUsage, ZERO_TOKENS } from './tokens.js';
import { validReplayEntryContent } from './replay-entry-validation.js';
import type {
  ReplayEntry,
  ReplayEntryContent,
  ReplayToolCall,
  RunInspectWarning,
  SessionReplay,
  SessionReplayRun,
  SessionRecords,
  TokenTotals,
} from './types.js';

/** 扩展按自己的边界最小化重放载荷；不给时观察层只展示 `extType`。 */
export type ExtensionReplayPayloadProjector = (
  event: ExtensionEvent,
) => Readonly<Record<string, unknown>> | undefined;

/** 已声明 owner 把原生会话事件投成现有闭合回放条目；平台负责补齐日志身份。 */
export type EventReplayEntryProjector = (event: SessionEvent) => ReplayEntryContent | undefined;

/** owner 选择本身不可信时必须终止回放，不能伪装成普通 projector 故障后静默降级。 */
export class ReplayProjectionConflictError extends Error {
  readonly code = 'REPLAY_PROJECTION_CONFLICT' as const;
  readonly eventType: string;

  constructor(eventType: string, message = `事件回放类型 ${eventType} 的 owner 存在冲突。`) {
    super(message);
    this.name = 'ReplayProjectionConflictError';
    this.eventType = eventType;
  }
}

/** 跨包识别 fail-closed 冲突，不依赖 Core 反向导入具体插件运行时。 */
export function isReplayProjectionConflictError(
  error: unknown,
): error is ReplayProjectionConflictError {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as Readonly<Record<string, unknown>>).code === 'REPLAY_PROJECTION_CONFLICT'
  );
}

/** 一块：从上一块结束之后到这次运行收场为止。`segment` 是严格按 D3 划的那一段。 */
interface Block {
  readonly runId?: string;
  readonly from: number;
  readonly to: number;
  readonly segment?: Segment;
  /** 这个 `runId` 在日志里开了不止一次——只取了最近那一段。 */
  readonly reopened: boolean;
}

/** 日志里出现过的 `runId`，**按首次出现的顺序**。 */
function runIdsOf(records: SessionRecords): readonly string[] {
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const { value } of records) {
    if (value.type !== 'run.model' && value.type !== 'run.settled') {
      continue;
    }
    if (!seen.has(value.runId)) {
      seen.add(value.runId);
      ids.push(value.runId);
    }
  }
  return ids;
}

interface PickedSegment {
  readonly runId: string;
  readonly segment: Segment;
  readonly reopened: boolean;
}

/**
 * 每个 `runId` 取**最近一段**，与 `inspectRun` 同一条规矩。
 *
 * 取最早那一段是另一条路，不走：重开意味着前一段被打断，而用户要看的是最后真正
 * 跑起来的那一次。两处取法不同的下场是同一个 `runId` 在两个页面上显示不同的内容。
 */
function pickSegments(records: SessionRecords): readonly PickedSegment[] {
  const picked: PickedSegment[] = [];
  for (const runId of runIdsOf(records)) {
    const all = segmentsOf(records, runId);
    const segment = all[all.length - 1];
    if (segment !== undefined) {
      picked.push({ runId, segment, reopened: all.length > 1 });
    }
  }
  return [...picked].sort((left, right) => left.segment.startIndex - right.segment.startIndex);
}

/**
 * 把日志切成块。**块是一个划分**：连起来恰好覆盖 `0 .. records.length - 1`。
 *
 * 段之间互相重叠（并发前提被打破）时按游标钳一下——重叠的那一截归先开的那一块，
 * 而这件事本身由 `overlapping` 报出去，不靠钳的结果去暗示。
 */
function blocksOf(records: SessionRecords): readonly Block[] {
  const blocks: Block[] = [];
  let cursor = 0;
  for (const one of pickSegments(records)) {
    if (one.segment.endIndex < cursor) {
      continue;
    }
    const segment: Segment = {
      ...one.segment,
      startIndex: Math.max(one.segment.startIndex, cursor),
    };
    blocks.push({
      runId: one.runId,
      from: cursor,
      to: segment.endIndex,
      segment,
      reopened: one.reopened,
    });
    cursor = segment.endIndex + 1;
  }
  if (cursor <= records.length - 1) {
    blocks.push({ from: cursor, to: records.length - 1, reopened: false });
  }
  return blocks;
}

function rangeOf(from: number, to: number): Segment {
  return { startIndex: from, endIndex: to, opened: false, closed: false };
}

/**
 * 「几步」是在哪个范围上数的。
 *
 * 有段就只数段内——于是这个数字与 `inspectRun` 给出的**是同一个**。没有段的那一块
 * （老日志、只剩后半截）按整块数：那时它就是全部内容，不数等于把它的轮次凭空抹掉。
 *
 * 这个范围同时决定**哪些轮次留痕不再占条目**：两者必须是同一个范围，否则会出现
 * 「既被计进步数、又露在条目里」或者反过来「既没被数也没显示」的一条留痕。
 */
function countedRangeOf(block: Block): Segment {
  return block.segment ?? rangeOf(block.from, block.to);
}

/** 段首那条 `run.model`——**认 `runId`**，别的运行插进来的那条不算这次的头。 */
function headOf(records: SessionRecords, block: Block): { model?: string; profileId?: string } {
  const event = block.segment === undefined ? undefined : records[block.segment.startIndex]?.value;
  if (event?.type !== 'run.model' || event.runId !== block.runId) {
    return {};
  }
  return {
    model: event.model,
    ...(event.profileId === undefined ? {} : { profileId: event.profileId }),
  };
}

function tailOf(
  records: SessionRecords,
  block: Block,
): Extract<SessionEvent, { type: 'run.settled' }> | undefined {
  const event = block.segment?.closed === true ? records[block.segment.endIndex]?.value : undefined;
  return event?.type === 'run.settled' && event.runId === block.runId ? event : undefined;
}

/** 收场那一条能说出来的全部。没有它时**每一个字段都缺席**，不是一堆 0（design D8）。 */
function settledFieldsOf(settled: Extract<SessionEvent, { type: 'run.settled' }> | undefined) {
  if (settled === undefined) {
    return {};
  }
  return {
    status: settled.status satisfies RunStatus,
    steps: settled.steps,
    tokens: addUsage(ZERO_TOKENS, settled.usage satisfies Usage) satisfies TokenTotals,
    durationMs: settled.usage.wallMs,
    ...(settled.errorCode === undefined ? {} : { errorCode: settled.errorCode }),
    ...(settled.interruptedBy === undefined ? {} : { interruptedBy: settled.interruptedBy }),
  };
}

/** 块内最早 / 最晚的 `at`。一条带时刻的记录都没有时两个字段都缺席。 */
function spanOf(records: SessionRecords, block: Block): { startedAt?: number; endedAt?: number } {
  let startedAt: number | undefined;
  let endedAt: number | undefined;
  for (let index = block.from; index <= block.to; index += 1) {
    const when = records[index]?.value.at;
    if (when === undefined) {
      continue;
    }
    startedAt = startedAt === undefined ? when : Math.min(startedAt, when);
    endedAt = endedAt === undefined ? when : Math.max(endedAt, when);
  }
  return {
    ...(startedAt === undefined ? {} : { startedAt }),
    ...(endedAt === undefined ? {} : { endedAt }),
  };
}

function warningsOf(records: SessionRecords, block: Block): readonly RunInspectWarning[] {
  if (block.segment === undefined || block.runId === undefined) {
    // 没有运行标记的那一块**不报 `unsettled`**：它压根没开过，谈不上没收场。
    return [];
  }
  const seq = records[block.segment.startIndex]?.seq ?? 0;
  return [
    ...(block.reopened ? [{ issue: 'reopened' as const, seq }] : []),
    ...(block.segment.closed ? [] : [{ issue: 'unsettled' as const, seq }]),
    ...overlapsIn(records, block.segment, block.runId),
  ];
}

function inRange(index: number, range: Segment): boolean {
  return index >= range.startIndex && index <= range.endIndex;
}

/**
 * 这一条是不是**已经进了别的字段**，因此不该再占一条条目。
 *
 * 两类：数进「几步」的轮次留痕（范围见 `countedRangeOf`），以及这次运行自己的
 * 那两条边界记账（它们已经成了 `runId` / `model` / `status` / `tokens`）。
 *
 * **别的运行插进来的边界照常显示**——它们是并发前提被打破的现场证据，藏起来的话
 * 用户看到的就只是一个莫名其妙的数字。
 */
function isAccountedFor(record: StoredRecord<SessionEvent>, index: number, block: Block): boolean {
  const event = record.value;
  if (inRange(index, countedRangeOf(block)) && isTurnBoundaryNotice(event)) {
    return true;
  }
  if (block.segment === undefined || !inRange(index, block.segment)) {
    return false;
  }
  return (
    (event.type === 'run.model' || event.type === 'run.settled') && event.runId === block.runId
  );
}

function baseOf(record: StoredRecord<SessionEvent>, includeDuration = true) {
  return {
    seq: record.seq,
    ...(record.value.at === undefined ? {} : { at: record.value.at }),
    ...(includeDuration && record.value.durationMs !== undefined
      ? { durationMs: record.value.durationMs }
      : {}),
  };
}

/**
 * 冻结进 v1 的四类裸原生事件仍由 Core 保留 canonical 兼容解释。
 *
 * 在签名 ownership proof 与受信 compat capsule 落地前，manifest 的自报声明不能证明
 * 历史所有权；因此这些事件必须先于运行时 owner projector 解释，避免错误或恶意插件
 * 抢占同名事件并重写既有日志。owner descriptor 目前只用于等价性对账，不能覆盖这里。
 */
function legacyNativeEntryOf(event: SessionEvent): ReplayEntryContent | undefined {
  switch (event.type) {
    case 'memory.injected':
      return {
        kind: 'memory',
        scope: event.scope,
        text: event.text,
        ...(event.source === undefined ? {} : { source: event.source }),
      };
    case 'work.injected':
      return {
        kind: 'work',
        text: event.text,
        ...(event.workIds === undefined ? {} : { workIds: event.workIds }),
      };
    case 'subagent.report':
      return {
        kind: 'subagent-report',
        text: event.text,
        subagentId: event.subagentId,
        status: event.status,
        ...(event.expert === undefined ? {} : { expert: event.expert }),
      };
    case 'member.wakeup':
      return {
        kind: 'member-wakeup',
        text: event.text,
        member: event.member,
        workItemId: event.workItemId,
        status: event.status,
      };
    default:
      return undefined;
  }
}

/**
 * 一条记录 → 一条条目。
 *
 * `assistant.message` 的工具调用由调用方回填（配对判据在 `scanSegment` 里，只此一份），
 * 已配对的 `tool.result` 由调用方跳过——落到这里的 `tool.result` 都是配不上的那些。
 */
function entryOf(
  record: StoredRecord<SessionEvent>,
  extensionPayloadProjector: ExtensionReplayPayloadProjector | undefined,
  eventEntryProjector: EventReplayEntryProjector | undefined,
): ReplayEntry {
  const event = record.value;
  const base = baseOf(record, event.type !== 'approval.resolved');
  try {
    const projected = validReplayEntryContent(
      legacyNativeEntryOf(event) ?? eventEntryProjector?.(event),
    );
    if (projected !== undefined) {
      return { ...projected, ...base } as ReplayEntry;
    }
  } catch (error) {
    if (isReplayProjectionConflictError(error)) {
      throw error;
    }
    // owner 投影失败不得吞掉日志事实；下面按平台已知语义或中性逃生舱继续。
  }
  switch (event.type) {
    case 'system.prompt':
      return {
        ...base,
        kind: 'system-prompt',
        text: event.text,
        ...(event.sections === undefined ? {} : { sections: event.sections }),
        ...(event.promptHash === undefined ? {} : { promptHash: event.promptHash }),
      };
    case 'user.message':
      return {
        ...base,
        kind: 'user',
        text: event.text,
        attachments: event.attachments?.length ?? 0,
      };
    case 'assistant.message':
      return {
        ...base,
        kind: 'assistant',
        ...(event.text === undefined ? {} : { text: event.text }),
        ...(event.reasoning === undefined ? {} : { reasoning: event.reasoning }),
        toolCalls: [],
      };
    default:
      return tailEntryOf(event, base, extensionPayloadProjector);
  }
}

/**
 * `entryOf` 的后半截。
 *
 * **拆开纯粹是为了圈复杂度上限**（一个 switch 就是一堆分支点），不是因为这两组
 * 在语义上有什么分别。加新档时随便放哪一半，只要那一半没顶到上限。
 */
function tailEntryOf(
  event: SessionEvent,
  base: ReturnType<typeof baseOf>,
  extensionPayloadProjector: ExtensionReplayPayloadProjector | undefined,
): ReplayEntry {
  switch (event.type) {
    case 'session.started':
      return {
        ...base,
        kind: 'session-started',
        sessionId: event.sessionId,
        ...(event.cwd === undefined ? {} : { cwd: event.cwd }),
      };
    case 'session.forked':
      return {
        ...base,
        kind: 'session-forked',
        parentSessionId: event.parentSessionId,
        parentSeq: event.parentSeq,
        seedCount: event.seedCount,
      };
    case 'run.tools':
      return {
        ...base,
        kind: 'run-tools',
        tools: event.tools,
      };
    case 'approval.requested':
      return {
        ...base,
        kind: 'approval-requested',
        approvalId: event.approvalId,
        callId: event.callId,
        toolName: event.toolName,
        actionSummary: event.actionSummary,
        mode: event.mode,
        modeSource: event.modeSource,
      };
    case 'approval.resolved':
      return {
        ...base,
        kind: 'approval-resolved',
        approvalId: event.approvalId,
        auditId: event.auditId,
        decision: event.decision,
        source: event.source,
        ...(event.candidateId === undefined ? {} : { candidateId: event.candidateId }),
        ...(event.matchedRuleId === undefined ? {} : { matchedRuleId: event.matchedRuleId }),
        ...(event.matchedRuleIds === undefined ? {} : { matchedRuleIds: event.matchedRuleIds }),
        ...(event.actualScope === undefined ? {} : { actualScope: event.actualScope }),
        ...(event.ruleScope === undefined ? {} : { ruleScope: event.ruleScope }),
        ...(event.ruleActive === undefined ? {} : { ruleActive: event.ruleActive }),
      };
    default:
      return finalEntryOf(event, base, extensionPayloadProjector);
  }
}

/** `tailEntryOf` 再拆一半，只为守住复杂度与函数行数门禁。 */
function finalEntryOf(
  event: SessionEvent,
  base: ReturnType<typeof baseOf>,
  extensionPayloadProjector: ExtensionReplayPayloadProjector | undefined,
): ReplayEntry {
  switch (event.type) {
    case 'session.notice':
      return {
        ...base,
        kind: 'notice',
        level: event.level,
        message: event.message,
        ...(event.code === undefined ? {} : { code: event.code }),
      };
    case 'tool.result':
      return {
        ...base,
        kind: 'orphan-tool-result',
        callId: event.callId,
        name: event.name,
        outcome: event.isError === true ? 'error' : 'ok',
        ...(event.code === undefined ? {} : { code: event.code }),
        ...toolOutputFieldsOf(event.output),
      };
    default: {
      /*
       * 逃生舱。**扩展事件多带一栏 `extType`**：`type` 对那一支恒等于字符串
       * `extension`（信封的名字），十个能力块落下的记录只带 `type` 就长成同一条，
       * 而其中一条的全部意义就是给人读（宿主的 `summon.selected`：
       * 「这段对话中途换过人吗」）。`extType` 是投影键，也是这一档唯一说得出
       * 「谁落的哪一件事」的那一栏。私有载荷不默认随行；扩展只有显式登记一份
       * 最小化展示投影后，客户端才能收到那份展示载荷。
       */
      const extensionPayload =
        event.type === 'extension' ? extensionPayloadProjector?.(event) : undefined;
      return {
        ...base,
        kind: 'other',
        eventType: event.type,
        ...(event.type === 'extension'
          ? {
              extType: event.extType,
              ...(extensionPayload === undefined ? {} : { extensionPayload }),
            }
          : {}),
      };
    }
  }
}

interface Pairing {
  /** 发起序号 → 那一条 `assistant.message` 上的调用。 */
  readonly byCallSeq: ReadonlyMap<number, readonly ReplayToolCall[]>;
  /** 调用标识 → 工具调用；审批请求靠它关联已记录的原始参数。 */
  readonly byCallId: ReadonlyMap<string, ReplayToolCall>;
  /** 已经挂到某次调用上的结果序号，这些不再单独占条目。 */
  readonly pairedResultSeqs: ReadonlySet<number>;
  readonly approvalDurations: ReadonlyMap<string, number>;
}

/**
 * 整块扫一遍做配对，**而不是只扫段内**。
 *
 * 缝里真出现 `assistant.message` 时（日志坏了），只扫段内会让它的工具调用一条不剩地
 * 消失——正是「别静默丢」要防的那一种。轮次计数仍然只看段内，两者分开。
 */
function pairingOf(records: SessionRecords, block: Block): Pairing {
  const scan = scanSegment(records, rangeOf(block.from, block.to));
  const byCallSeq = new Map<number, ReplayToolCall[]>();
  const byCallId = new Map<string, ReplayToolCall>();
  const pairedResultSeqs = new Set<number>();
  const approvalDurations = new Map<string, number>();
  for (const call of scan.toolCalls) {
    const bucket = byCallSeq.get(call.seq) ?? [];
    bucket.push(call);
    byCallSeq.set(call.seq, bucket);
    byCallId.set(call.callId, call);
    if (call.resultSeq !== undefined) {
      pairedResultSeqs.add(call.resultSeq);
    }
  }
  for (let index = block.from; index <= block.to; index += 1) {
    const event = records[index]?.value;
    if (event?.type === 'approval.resolved' && event.durationMs !== undefined) {
      approvalDurations.set(event.approvalId, event.durationMs);
    }
  }
  return { byCallSeq, byCallId, pairedResultSeqs, approvalDurations };
}

function entryWithPairing(
  entry: ReplayEntry,
  byCallSeq: Pairing['byCallSeq'],
  byCallId: Pairing['byCallId'],
  approvalDurations: Pairing['approvalDurations'],
): ReplayEntry {
  if (entry.kind === 'assistant') {
    return { ...entry, toolCalls: byCallSeq.get(entry.seq) ?? [] };
  }
  if (entry.kind !== 'approval-requested') {
    return entry;
  }
  const call = byCallId.get(entry.callId);
  const durationMs = approvalDurations.get(entry.approvalId);
  return {
    ...entry,
    ...(call?.input === undefined ? {} : { input: call.input }),
    ...(call?.malformedInput === undefined ? {} : { malformedInput: call.malformedInput }),
    ...(durationMs === undefined ? {} : { durationMs }),
  };
}

function entriesOf(
  records: SessionRecords,
  block: Block,
  extensionPayloadProjector: ExtensionReplayPayloadProjector | undefined,
  eventEntryProjector: EventReplayEntryProjector | undefined,
): readonly ReplayEntry[] {
  const { byCallSeq, byCallId, pairedResultSeqs, approvalDurations } = pairingOf(records, block);
  const entries: ReplayEntry[] = [];
  for (let index = block.from; index <= block.to; index += 1) {
    const record = records[index];
    if (record === undefined || isAccountedFor(record, index, block)) {
      continue;
    }
    if (record.value.type === 'tool.result' && pairedResultSeqs.has(record.seq)) {
      continue;
    }
    const entry = entryOf(record, extensionPayloadProjector, eventEntryProjector);
    entries.push(entryWithPairing(entry, byCallSeq, byCallId, approvalDurations));
  }
  const inheritedPrompt = inheritedPromptOf(records, block, entries);
  if (inheritedPrompt !== undefined) {
    entries.unshift(inheritedPrompt);
  }
  return entries;
}

function inheritedPromptOf(
  records: SessionRecords,
  block: Block,
  entries: readonly ReplayEntry[],
): Extract<ReplayEntry, { kind: 'system-prompt' }> | undefined {
  const startIndex = block.segment?.startIndex ?? block.from;
  for (let index = startIndex; index >= 0; index -= 1) {
    const record = records[index];
    if (record?.value.type !== 'system.prompt') {
      continue;
    }
    if (entries.some((entry) => entry.kind === 'system-prompt' && entry.seq === record.seq)) {
      return undefined;
    }
    const entry = entryOf(record, undefined, undefined);
    return entry.kind === 'system-prompt' ? { ...entry, inherited: true } : undefined;
  }
  return undefined;
}

function runOf(
  records: SessionRecords,
  block: Block,
  extensionPayloadProjector: ExtensionReplayPayloadProjector | undefined,
  eventEntryProjector: EventReplayEntryProjector | undefined,
): SessionReplayRun {
  const settled = tailOf(records, block);
  const counted = scanSegment(records, countedRangeOf(block));
  return {
    ...(block.runId === undefined ? {} : { runId: block.runId }),
    ...headOf(records, block),
    turns: counted.turns,
    ...settledFieldsOf(settled),
    ...spanOf(records, block),
    entries: entriesOf(records, block, extensionPayloadProjector, eventEntryProjector),
    warnings: warningsOf(records, block),
  };
}

/**
 * 折出一条会话的回放。
 *
 * 空日志折出**零块**：一份什么都没有的日志与「有一次运行但没记账」是两回事，
 * 造一个空块出来等于让界面显示一次并不存在的运行。
 */
export function foldSessionReplay(
  records: SessionRecords,
  extensionPayloadProjector?: ExtensionReplayPayloadProjector,
  eventEntryProjector?: EventReplayEntryProjector,
): SessionReplay {
  return {
    events: records.length,
    runs: blocksOf(records).map((block) =>
      runOf(records, block, extensionPayloadProjector, eventEntryProjector),
    ),
  };
}

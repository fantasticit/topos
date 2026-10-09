/**
 * 「哪些事件属于这次运行」——**全仓只有这一份答案**（`topos-observability` design D3）。
 *
 * ## 为什么单独一个文件
 *
 * 轮次留痕（`topos.turn.*`）借 `session.notice` 承载，字段只有 `level / message /
 * code / at`——**不带 `runId`**。所以一次运行的范围只能靠位置界定：带该 `runId` 的
 * `run.model` 之后、带同一 `runId` 的 `run.settled` 之前。
 *
 * 这条推断有两个消费者（`inspect.ts` 按 `runId` 取一次运行的明细，`replay.ts` 把一整份
 * 日志摊成它的每一次运行），而**两处各写一遍分段**正是本 change 一直在防的事：
 * 上一轮刚为此删掉了一个模块（`attributeSessionFailures`，它只做「`run.model` 开一段、
 * `run.settled` 闭一段」这一遍扫，识别不了重开与交错）。分歧的形态是**数字变得莫名其妙，
 * 而没有任何东西会报错**。
 *
 * ## 前提：同一会话同时至多一次运行
 *
 * 今天成立（宿主有 `runBudget`，会话表有相位，`session.submit` 撞上 running 会被拒），
 * 但**没有任何东西在运行时钉住它**。前提被打破时的处置是**取最近一段并报出来**，
 * 由调用方把 `reopened` / `overlapping` 交给用户，绝不默默给一个混起来的数字。
 */
import { TURN_NOTICE_CODES } from '../loop/types.js';
import type { SessionEvent } from '../session/types.js';
import type { ToolErrorCode } from '../tools/types.js';

import type { RunInspectWarning, SessionRecords } from './types.js';

export interface Segment {
  /** `records` 下标，闭区间。 */
  readonly startIndex: number;
  readonly endIndex: number;
  /** 段首是不是一条 `run.model`。`run.settled` 孤零零出现时为 false。 */
  readonly opened: boolean;
  /** 有没有配对的 `run.settled`。老日志与崩在中途的运行为 false。 */
  readonly closed: boolean;
}

/**
 * 把日志切成这个 `runId` 的若干段。
 *
 * 一次运行**本该只有一段**。切出多段即前提被打破，调用方据段数报 `reopened`。
 */
export function segmentsOf(records: SessionRecords, runId: string): readonly Segment[] {
  const segments: Segment[] = [];
  let open: number | undefined;
  records.forEach((record, index) => {
    const event = record.value;
    if (event.type === 'run.model' && event.runId === runId) {
      if (open !== undefined) {
        segments.push({ startIndex: open, endIndex: index - 1, opened: true, closed: false });
      }
      open = index;
      return;
    }
    if (event.type === 'run.settled' && event.runId === runId) {
      segments.push({
        startIndex: open ?? index,
        endIndex: index,
        opened: open !== undefined,
        closed: true,
      });
      open = undefined;
    }
  });
  if (open !== undefined) {
    segments.push({
      startIndex: open,
      endIndex: records.length - 1,
      opened: true,
      closed: false,
    });
  }
  return segments;
}

/** 段内插进来的**别的** `runId`。它们的存在就是「同时至多一次运行」被打破的证据。 */
export function overlapsIn(
  records: SessionRecords,
  segment: Segment,
  runId: string,
): readonly RunInspectWarning[] {
  const seen = new Set<string>();
  const warnings: RunInspectWarning[] = [];
  for (let index = segment.startIndex; index <= segment.endIndex; index += 1) {
    const record = records[index];
    if (record === undefined) {
      continue;
    }
    const event = record.value;
    const isRunMark = event.type === 'run.model' || event.type === 'run.settled';
    if (!isRunMark || event.runId === runId || seen.has(event.runId)) {
      continue;
    }
    seen.add(event.runId);
    warnings.push({ issue: 'overlapping', seq: record.seq, otherRunId: event.runId });
  }
  return warnings;
}

/**
 * 一次工具调用，**连同它的结果**（如果配得上）。
 *
 * `outcome` 缺席即**这次调用没有结果**——运行被掐在中途、进程崩了，或日志被截断。
 * 那与「结果是失败」是两回事，抹平它们会让排障第一眼就走错方向。
 */
export interface ScannedToolCall {
  readonly callId: string;
  readonly name: string;
  /** 发起这次调用的 `assistant.message` 的日志序号。 */
  readonly seq: number;
  /** 模型给的入参，原样。工具明细没有它就写不出具体目标。 */
  readonly input?: unknown;
  /** 入参不是合法 JSON 时模型吐出来的原文。有它即 `input` 必然缺席。 */
  readonly malformedInput?: string;
  readonly outcome?: 'ok' | 'error';
  readonly code?: ToolErrorCode;
  /** 结果正文的原始字数。 */
  readonly outputChars?: number;
  /** 结果正文的有界开头。 */
  readonly outputPreview?: string;
  readonly outputTruncated?: boolean;
  /** 结果那一条的日志序号。缺席即没有结果。 */
  readonly resultSeq?: number;
}

/**
 * 一条**配不上任何调用**的工具结果：日志被截断，或结果与调用跨了运行边界。
 *
 * 它必须显示得出来。静默丢掉的话，界面上是「这次运行什么都没干」，而真相是
 * 日志缺了一截——两者在排障时的下一步完全相反。
 */
export interface OrphanToolResult {
  readonly seq: number;
  readonly at?: number;
  readonly callId: string;
  readonly name: string;
  readonly outcome: 'ok' | 'error';
  readonly code?: ToolErrorCode;
  readonly outputChars: number;
  readonly outputPreview: string;
  readonly outputTruncated: boolean;
}

/**
 * 这条留痕是不是**一次轮次的边界记账**。
 *
 * 判据住在这里而不是各消费者手里：`scanSegment` 拿 `started` 数「几步」，回放拿这两条
 * 决定哪些留痕已经被那个数字表达过、不必再占一条条目。两处各写一遍码名的下场是
 * 改一次码，一边照数、另一边照显示，于是同一条留痕**既被计进步数又露在条目里**。
 *
 * `empty` / `rejected` **不在此列**：它们说的是这一轮的结局（首次认领为空、被拦截器
 * 拒绝），而「几步」答不出这两件事——藏起来就真的没人知道了。
 */
export function isTurnBoundaryNotice(event: SessionEvent): boolean {
  return (
    event.type === 'session.notice' &&
    (event.code === TURN_NOTICE_CODES.started || event.code === TURN_NOTICE_CODES.ended)
  );
}

export interface SegmentScan {
  /** `topos.turn.started` 的条数。 */
  readonly turns: number;
  /** 工具调用**按发起顺序**排；结果按 `callId` 回填。 */
  readonly toolCalls: readonly ScannedToolCall[];
  readonly orphanResults: readonly OrphanToolResult[];
  /**
   * 段内作证过的派生会话（U11）：扩展事件的 `derivedSessionId`，按完整会话标识记。
   * 过渡期另收旧原生报告事件的本地标识（C5 迁完即删）。
   */
  readonly attested: ReadonlySet<string>;
}

const TOOL_OUTPUT_PREVIEW_CHARS = 20_000;

export function toolOutputFieldsOf(output: string) {
  return {
    outputChars: output.length,
    outputPreview: output.slice(0, TOOL_OUTPUT_PREVIEW_CHARS),
    outputTruncated: output.length > TOOL_OUTPUT_PREVIEW_CHARS,
  };
}

function outcomeOf(event: Extract<SessionEvent, { type: 'tool.result' }>) {
  return {
    outcome: event.isError === true ? ('error' as const) : ('ok' as const),
    ...(event.code === undefined ? {} : { code: event.code }),
    ...toolOutputFieldsOf(event.output),
    ...(event.at === undefined ? {} : { at: event.at }),
    ...(event.durationMs === undefined ? {} : { durationMs: event.durationMs }),
  };
}

function callsIn(record: SessionRecords[number]): readonly ScannedToolCall[] {
  const event = record.value;
  if (event.type !== 'assistant.message') {
    return [];
  }
  return (event.toolCalls ?? []).map((call) => ({
    callId: call.callId,
    name: call.name,
    seq: record.seq,
    ...(call.input === undefined ? {} : { input: call.input }),
    ...(call.malformedInput === undefined ? {} : { malformedInput: call.malformedInput }),
  }));
}

/** 扫一段：数轮次、配对工具调用与结果、收集报告过的子代理标识。 */
export function scanSegment(records: SessionRecords, segment: Segment): SegmentScan {
  const calls: ScannedToolCall[] = [];
  const byCallId = new Map<string, number>();
  const orphanResults: OrphanToolResult[] = [];
  const attested = new Set<string>();
  let turns = 0;

  for (let index = segment.startIndex; index <= segment.endIndex; index += 1) {
    const record = records[index];
    if (record === undefined) {
      continue;
    }
    const event: SessionEvent = record.value;
    if (event.type === 'session.notice' && event.code === TURN_NOTICE_CODES.started) {
      turns += 1;
    } else if (event.type === 'assistant.message') {
      for (const call of callsIn(record)) {
        byCallId.set(call.callId, calls.length);
        calls.push(call);
      }
    } else if (event.type === 'tool.result') {
      const at = byCallId.get(event.callId);
      const call = at === undefined ? undefined : calls[at];
      if (at === undefined || call === undefined) {
        orphanResults.push({
          seq: record.seq,
          ...(event.at === undefined ? {} : { at: event.at }),
          callId: event.callId,
          name: event.name,
          ...outcomeOf(event),
        });
      } else {
        calls[at] = { ...call, ...outcomeOf(event), resultSeq: record.seq };
      }
    } else if (event.type === 'extension' && event.derivedSessionId !== undefined) {
      attested.add(event.derivedSessionId);
    } else if (event.type === 'subagent.report') {
      attested.add(event.subagentId);
    }
  }
  return { turns, toolCalls: calls, orphanResults, attested };
}

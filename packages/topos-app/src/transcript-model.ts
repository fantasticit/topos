import { REPLAY_NOTICE_CODES } from '@topos/core/protocol';
import type { RequestFrame, ServerFrame } from '@topos/core/protocol';

import { requestStatusOf, type RequestOutcomeStatus } from './pending-request.js';

export type GuiRowKind =
  'text' | 'think' | 'tool' | 'task' | 'subagent' | 'workflow' | 'unknown' | 'request' | 'notice';
export type GuiRowRole = 'user' | 'assistant';

export interface GuiRow {
  readonly id: string;
  readonly kind: GuiRowKind;
  readonly callId?: string | undefined;
  readonly frozen: boolean;
  readonly preview?: string | undefined;
  readonly text?: string | undefined;
  readonly seq: number;
  readonly role?: GuiRowRole | undefined;
  readonly status?: string | undefined;
  readonly name?: string | undefined;
  readonly requestType?: 'permission' | 'input' | 'unknown' | undefined;
  readonly violationKind?: string | undefined;
  readonly enforcedBy?: 'policy' | 'kernel' | undefined;
  readonly toolName?: string | undefined;
  readonly choiceIds?: readonly string[] | undefined;
  readonly parentId?: string | undefined;
  readonly locator?: string | undefined;
  readonly focused?: boolean | undefined;
}

export interface TranscriptState {
  readonly rows: readonly GuiRow[];
  readonly lastSeq: number;
  readonly seen: ReadonlySet<number>;
  /**
   * 上面那个集合属于**哪一次运行**。
   *
   * 序号由服务端按运行计数（每次运行从头数），而这份转录活得和会话一样久。
   * 不记住这一点，第二次运行的第 1 号帧会撞上第一次留下的第 1 号被丢掉——
   * 用户说第二句话，界面上什么都不出现。
   */
  readonly seenRunId?: string | undefined;
}

export function emptyTranscript(): TranscriptState {
  return { rows: [], lastSeq: 0, seen: new Set() };
}

export function applyFrame(state: TranscriptState, frame: ServerFrame): TranscriptState {
  const runId =
    typeof (frame as { runId?: unknown }).runId === 'string'
      ? (frame as { runId: string }).runId
      : undefined;
  /*
   * 换了一次运行就换一套序号。**帧不清**——它们是这个会话的转录，
   * 换运行不等于换话题。
   *
   * 没带 `runId` 的帧（老服务端）退回按会话去重：那是增补之前的行为，
   * 重复渲染比漏一帧更糟。
   */
  const fresh = runId !== undefined && runId !== state.seenRunId;
  if (!fresh && state.seen.has(frame.seq)) {
    return state;
  }
  const seen = fresh ? new Set<number>() : new Set(state.seen);
  seen.add(frame.seq);
  if (frame.kind === 'request') {
    return {
      lastSeq: frame.seq,
      seen,
      rows: [...state.rows, requestRowOf(frame)],
    };
  }
  const next = applyEvent(
    state,
    frame.seq,
    seen,
    frame.event as { type: string } & Record<string, unknown>,
  );
  // **在这一处统一补上**：`applyEvent` 有十来个 return 分支，逐个带这个字段
  // 迟早漏掉一个，而漏掉的那一支会让去重悄悄退回按会话——同一段内容出现两次。
  return { ...next, seenRunId: runId ?? state.seenRunId };
}

function requestRowOf(frame: RequestFrame): GuiRow {
  const request = frame.request;
  const base: GuiRow = {
    id: frame.id,
    kind: 'request',
    seq: frame.seq,
    frozen: false,
  };
  if (request.type === 'permission') {
    return {
      ...base,
      requestType: 'permission',
      ...(request.callId === undefined ? {} : { callId: request.callId }),
      ...(request.toolName === undefined ? {} : { toolName: request.toolName }),
      violationKind: request.violation.kind,
      ...(request.violation.enforcedBy === undefined
        ? {}
        : { enforcedBy: request.violation.enforcedBy }),
    };
  }
  if (request.type === 'input') {
    return {
      ...base,
      requestType: 'input',
      preview: request.prompt,
      ...(request.choices === undefined
        ? {}
        : { choiceIds: request.choices.map((choice) => choice.id) }),
    };
  }
  return { ...base, requestType: 'unknown' };
}

function applyEvent(
  state: TranscriptState,
  seq: number,
  seen: ReadonlySet<number>,
  event: { type: string } & Record<string, unknown>,
): TranscriptState {
  if (event.type === 'message.delta') {
    return appendDelta(state, seq, seen, event);
  }
  if (event.type === 'notice' && event.code === REPLAY_NOTICE_CODES.user) {
    return appendUserTurn(state, seq, seen, event);
  }
  if (event.type === 'message.end') {
    return freezeText(state, seq, seen, event);
  }
  if (
    event.type === 'tool.started' ||
    // 模型**正在生成**这次调用的入参（协议次版本 11）。走同一条归组：
    // 它与随后的开始、结束是同一个 `callId`，先画一行"待定"再画一行"开始"
    // 会让一次调用在屏幕上变成两件事。
    event.type === 'tool.pending' ||
    event.type === 'tool.progress' ||
    event.type === 'tool.finished'
  ) {
    return upsertTool(state, seq, seen, event);
  }
  if (event.type === 'work.delta') {
    return applyWorkDelta(state, seq, seen, event);
  }
  if (event.type === 'work.focus') {
    return applyWorkFocus(state, seq, seen, event);
  }
  if (
    event.type === 'subagent.started' ||
    event.type === 'subagent.status' ||
    event.type === 'subagent.report'
  ) {
    return applySubagent(state, seq, seen, event);
  }
  return {
    lastSeq: seq,
    seen,
    rows: [
      ...state.rows,
      {
        id: `unknown-${seq}`,
        kind: knownType(event.type) ? 'notice' : 'unknown',
        seq,
        frozen: true,
      },
    ],
  };
}

/**
 * 从会话日志恢复出来的**用户那一轮**。
 *
 * 协议里没有"用户消息"事件（那个方向的东西不由 agent 发出），投影只能把它降级成
 * 一条带码的 `notice`。这里把它认回来画成定稿的用户行——`AppTranscript` 只渲染
 * `text` 与 `tool` 两种行，留在 notice 上等于这句话在界面上不存在。
 *
 * **一定是 `frozen`**：不定稿的话，紧随其后的助手 delta 会拼进这一行
 * （`appendDelta` 认的就是"最后一行是未定稿的 text"），用户的问题和模型的回答
 * 会黏成同一个气泡。
 */
function appendUserTurn(
  state: TranscriptState,
  seq: number,
  seen: ReadonlySet<number>,
  event: Record<string, unknown>,
): TranscriptState {
  const text = typeof event.message === 'string' ? event.message : '';
  return {
    ...state,
    lastSeq: seq,
    seen,
    rows: [
      ...state.rows,
      {
        id: `replay-user-${seq}`,
        kind: 'text',
        frozen: true,
        text,
        preview: text,
        seq,
        role: 'user',
      },
    ],
  };
}

function appendDelta(
  state: TranscriptState,
  seq: number,
  seen: ReadonlySet<number>,
  event: Record<string, unknown>,
): TranscriptState {
  const text = typeof event.text === 'string' ? event.text : '';
  const kind: GuiRowKind = event.channel === 'reasoning' ? 'think' : 'text';
  const rows = [...state.rows];
  const last = rows[rows.length - 1];
  if (last !== undefined && last.kind === kind && !last.frozen) {
    rows[rows.length - 1] = { ...last, text: `${last.text ?? ''}${text}`, seq };
    return { rows, lastSeq: seq, seen };
  }
  rows.push({
    id: `${kind}-${seq}`,
    kind,
    seq,
    frozen: false,
    text,
    role: 'assistant',
  });
  return { rows, lastSeq: seq, seen };
}

function freezeText(
  state: TranscriptState,
  seq: number,
  seen: ReadonlySet<number>,
  event: Record<string, unknown>,
): TranscriptState {
  const kind: GuiRowKind = event.channel === 'reasoning' ? 'think' : 'text';
  const rows = state.rows.map((row) =>
    row.kind === kind && !row.frozen ? { ...row, frozen: true, seq } : row,
  );
  return { rows, lastSeq: seq, seen };
}

/**
 * 字节数的人读形态。**不引渲染层的那一份**：转录模型是纯状态，
 * 它不该为了一个数字去依赖 React 那一侧的模块。
 */
const BYTE_UNITS = ['B', 'KB', 'MB', 'GB'] as const;

export function formatBytes(bytes: number): string {
  let value = Math.max(bytes, 0);
  let unit = 0;
  while (value >= 1024 && unit < BYTE_UNITS.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${unit === 0 ? String(Math.round(value)) : value.toFixed(1)} ${BYTE_UNITS[unit] ?? 'B'}`;
}

function upsertTool(
  state: TranscriptState,
  seq: number,
  seen: ReadonlySet<number>,
  event: Record<string, unknown>,
): TranscriptState {
  const callId = typeof event.callId === 'string' ? event.callId : `tool-${seq}`;
  const rows = [...state.rows];
  const index = rows.findIndex((row) => row.callId === callId);
  const incoming = typeof event.text === 'string' ? event.text : '';
  const existing = index === -1 ? '' : (rows[index]?.preview ?? '');
  /*
   * 入参信号是**替换**，不是追加。
   *
   * `bytes` 本来就是累计值；照 `tool.progress` 那样拼起来，会得到
   * "接收入参 4.0 KB接收入参 12.0 KB接收入参 36.0 KB…" 这种越滚越长的废话，
   * 而它每一段都在说同一件事。
   */
  const preview =
    event.type === 'tool.pending'
      ? `接收入参 ${formatBytes(typeof event.bytes === 'number' ? event.bytes : 0)}`
      : `${existing}${incoming}`.slice(0, 200);
  const next: GuiRow = {
    id: callId,
    kind: 'tool',
    callId,
    seq,
    frozen: event.type === 'tool.finished',
    preview,
    ...(typeof event.name === 'string' ? { name: event.name } : {}),
  };
  if (index === -1) {
    rows.push(next);
  } else {
    rows[index] = { ...rows[index], ...next, frozen: rows[index]?.frozen === true || next.frozen };
  }
  return { rows, lastSeq: seq, seen };
}

function applyWorkDelta(
  state: TranscriptState,
  seq: number,
  seen: ReadonlySet<number>,
  event: Record<string, unknown>,
): TranscriptState {
  let rows =
    event.reset === true ? state.rows.filter((row) => row.kind !== 'task') : [...state.rows];
  for (const item of asObjects(event.added)) {
    rows = upsertNamed(rows, taskRowOf(item, seq));
  }
  for (const item of asObjects(event.changed)) {
    rows = upsertNamed(rows, taskRowOf(item, seq));
  }
  const removed = new Set(
    (Array.isArray(event.removed) ? event.removed : []).filter(
      (id): id is string => typeof id === 'string',
    ),
  );
  if (removed.size > 0) {
    rows = rows.filter((row) => row.kind !== 'task' || !removed.has(row.id.slice('task-'.length)));
  }
  return { rows, lastSeq: seq, seen };
}

function applyWorkFocus(
  state: TranscriptState,
  seq: number,
  seen: ReadonlySet<number>,
  event: Record<string, unknown>,
): TranscriptState {
  const focusId = typeof event.id === 'string' ? event.id : '';
  const rows = state.rows
    .filter((row) => row.kind !== 'workflow')
    .map((row) => {
      if (row.kind !== 'task') {
        return row;
      }
      return {
        ...row,
        focused: focusId !== '' && row.id === `task-${focusId}`,
      };
    });
  return { rows, lastSeq: seq, seen };
}

function applySubagent(
  state: TranscriptState,
  seq: number,
  seen: ReadonlySet<number>,
  event: Record<string, unknown>,
): TranscriptState {
  const rawId = typeof event.id === 'string' ? event.id : `sa-${seq}`;
  const id = `subagent-${rawId}`;
  const rows = [...state.rows];
  const existing = rows.find((row) => row.id === id);
  let preview = existing?.preview ?? '';
  let status = existing?.status;
  let name = existing?.name;
  let parentId = existing?.parentId;
  let locator = existing?.locator;
  if (typeof event.parentId === 'string') {
    parentId = event.parentId;
  }
  if (event.type === 'subagent.started') {
    name = typeof event.expert === 'string' ? event.expert : name;
    preview = typeof event.task === 'string' ? event.task : '';
    status = 'running';
  }
  if (event.type === 'subagent.status' && typeof event.status === 'string') {
    status = event.status;
  }
  if (event.type === 'subagent.report') {
    if (typeof event.status === 'string') {
      status = event.status;
    }
    if (typeof event.summary === 'string') {
      preview = event.summary;
    }
    if (typeof event.locator === 'string') {
      locator = event.locator;
    }
  }
  return {
    rows: upsertNamed(rows, {
      id,
      kind: 'subagent',
      seq,
      frozen: status !== undefined && status !== 'running',
      preview,
      ...(status === undefined ? {} : { status }),
      ...(name === undefined ? {} : { name }),
      ...(parentId === undefined ? {} : { parentId }),
      ...(locator === undefined ? {} : { locator }),
    }),
    lastSeq: seq,
    seen,
  };
}

function taskRowOf(item: Record<string, unknown>, seq: number): GuiRow | undefined {
  if (typeof item.id !== 'string' || typeof item.title !== 'string') {
    return undefined;
  }
  const status = typeof item.status === 'string' ? item.status : undefined;
  const done = status === 'done' || status === 'failed' || status === 'cancelled';
  return {
    id: `task-${item.id}`,
    kind: 'task',
    seq,
    frozen: done,
    preview: item.title,
    ...(typeof item.detail === 'string' ? { text: item.detail } : {}),
    ...(status === undefined ? {} : { status }),
  };
}

function upsertNamed(rows: readonly GuiRow[], next: GuiRow | undefined): GuiRow[] {
  if (next === undefined) {
    return [...rows];
  }
  const copy = [...rows];
  const index = copy.findIndex((row) => row.id === next.id);
  if (index === -1) {
    copy.push(next);
  } else {
    copy[index] = { ...copy[index], ...next };
  }
  return copy;
}

function asObjects(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.filter(
    (item): item is Record<string, unknown> => typeof item === 'object' && item !== null,
  );
}

function knownType(type: string): boolean {
  return (
    type.startsWith('run.') || type.startsWith('work.') || type === 'notice' || type === 'error'
  );
}

export function mergeFrameBatch(
  state: TranscriptState,
  frames: readonly ServerFrame[],
): TranscriptState {
  return frames.reduce(applyFrame, state);
}

export function visibleRows(
  rows: readonly GuiRow[],
  start: number,
  windowSize: number,
): readonly GuiRow[] {
  return rows.slice(start, start + windowSize);
}

export function surfaceRows(rows: readonly GuiRow[]): readonly GuiRow[] {
  return rows.filter(rowHasSurface);
}

export function projectRequestRow(
  row: GuiRow,
  ctx: {
    readonly pendingIds: readonly string[];
    readonly outcomes: Readonly<Record<string, RequestOutcomeStatus>>;
  },
): GuiRow {
  if (row.kind !== 'request') {
    return row;
  }
  const status = requestStatusOf(row, ctx);
  if (status === 'pending') {
    return { ...row, frozen: false, status: 'pending' };
  }
  return { ...row, frozen: true, ...(status === undefined ? {} : { status }) };
}

function rowHasSurface(row: GuiRow): boolean {
  if (row.kind === 'request') {
    return true;
  }
  if (row.kind === 'text' || row.kind === 'think') {
    return !row.frozen || (row.text ?? row.preview ?? '').trim() !== '';
  }
  return (row.preview ?? row.text ?? '').trim() !== '';
}

export type TranscriptBlock =
  | { readonly kind: 'user'; readonly row: GuiRow }
  | { readonly kind: 'assistant'; readonly rows: readonly GuiRow[] };

export function groupTurns(rows: readonly GuiRow[]): readonly TranscriptBlock[] {
  const blocks: TranscriptBlock[] = [];
  for (const row of rows) {
    if (row.role === 'user') {
      blocks.push({ kind: 'user', row });
      continue;
    }
    const last = blocks[blocks.length - 1];
    if (last?.kind === 'assistant') {
      blocks[blocks.length - 1] = { kind: 'assistant', rows: [...last.rows, row] };
    } else {
      blocks.push({ kind: 'assistant', rows: [row] });
    }
  }
  return blocks;
}

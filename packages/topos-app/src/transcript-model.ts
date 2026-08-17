import { REPLAY_NOTICE_CODES } from '@topos/core/protocol';
import type { RequestFrame, ServerFrame } from '@topos/core/protocol';

import { requestOutcomeOf, requestStatusOf, type RequestOutcomeEntry } from './pending-request.js';
import { toolDetailKindOf } from './process-names.js';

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
  /** 用户答出来的那句话。**只有答完的请求行才有**，未决的行没有结论可写。 */
  readonly answerValue?: string | undefined;
  /**
   * 详情该不该当 markdown 解析。
   *
   * 同是工具行，「接收入参 12 KB」是**我们自己拼的一行状态**，模型写的正文才是
   * markdown。差别在行里说清楚，渲染层就不必去猜某段文字长得像不像正文。
   *
   * 终端输出（Bash / Grep / Glob）也走 plain：它不是 markdown，丢进渲染器会
   * 把 URL 渲成按钮、把状态码粘在芯片后面。
   */
  readonly detailKind?: 'markdown' | 'plain' | undefined;
  readonly parentId?: string | undefined;
  readonly locator?: string | undefined;
  readonly focused?: boolean | undefined;
  /**
   * 这件事**谁在干**：`self` / `job` / `subagent` / `member` / `user`
   * （协议的 `WorkItemView.assignee`，不透明分类）。
   *
   * 它必须一路带到界面：少了它，一条正在后台跑的作业和一条 agent 自己顺手记下的
   * 清单项在屏幕上长得一模一样——用户没有任何办法看出"有东西在背后跑着"。
   */
  readonly assignee?: string | undefined;
  /**
   * 模型**正在生成的入参**有多少字节（`tool.pending`）。
   *
   * 单开一个字段，是因为它是**一行状态，不是正文**。此前它被写进 `preview`，
   * 而 `preview` 同时是后续真实输出的累加器——于是没有输出的工具从头到尾显示
   * 「接收入参 0 B」，有输出的则把真输出粘在占位后面
   * （实测：`接收入参 0 B/Users/zhaoxu/.bashrc: line 8: …`）。
   *
   * **只在真的有字节时才有值**：入参一次给全的工具，`bytes` 恒为 0，
   * 那行字连信息量都没有。
   */
  readonly argBytes?: number | undefined;
  /**
   * 受阻卡在什么上（协议的 `WorkBlockedView.kind`，同样不透明）。
   *
   * 只有 `status === 'blocked'` 时有意义。没有它，界面只能画一个灰掉的"受阻"，
   * 说不出等的是人、是依赖，还是配额。
   */
  readonly blockedKind?: string | undefined;
  /**
   * 这一条提示**连着重复了几次**。只有渲染层合并出来的行才有。
   *
   * 投影层不合并：它记的是事实，"发生过三次"和"发生过一次"是两回事。合并是
   * 呈现上的决定（三个几乎一样的大黄块会把正文挤没），因此值也只活在呈现层。
   */
  readonly repeats?: number | undefined;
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
      // **这一支也要带 `seenRunId`。** 不带的话下一帧的 `fresh` 判成 true、
      // `seen` 被清空，续传重发的旧帧就全部放行——而 `RequestFrame` 的 `runId`
      // 是必填的，于是每次审批 / ask_user 都会触发。实测：喂
      // `delta(1,'A') → request(2) → delta(3,'B') → delta(1,'A')` 得到 `A|BA`。
      seenRunId: runId ?? state.seenRunId,
      rows: [...state.rows, requestRowOf(frame)],
    };
  }
  const next = applyEvent(
    state,
    frame.seq,
    seen,
    frame.event as { type: string } & Record<string, unknown>,
    runId,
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

/**
 * 一行的标识。**必须带上运行标识**——序号由服务端按运行计数（每次运行从头数），
 * 而这份转录活得和会话一样久。只用 `${kind}-${seq}` 的话，第二次运行的第 2 号帧
 * 编出的思考行叫 `think-2`，第一次那条也叫 `think-2`：两条**不同的**行拿到同一个
 * React key，而 React 对重复 key 的处置是行为未定义——复用错元素、丢掉更新。
 *
 * 没带运行标识的帧（老服务端）退回原样：那种情况下 `seen` 也不按运行重置，
 * 撞号的帧根本进不来，编不出第二条同名行。
 */
function rowIdOf(runId: string | undefined, kind: string, seq: number): string {
  return runId === undefined ? `${kind}-${seq}` : `${runId}-${kind}-${seq}`;
}

function applyEvent(
  state: TranscriptState,
  seq: number,
  seen: ReadonlySet<number>,
  event: { type: string } & Record<string, unknown>,
  runId: string | undefined,
): TranscriptState {
  if (event.type === 'message.delta') {
    return appendDelta(state, seq, seen, event, runId);
  }
  if (event.type === 'notice' && event.code === REPLAY_NOTICE_CODES.user) {
    return appendUserTurn(state, seq, seen, event, runId);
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
    return upsertTool(state, seq, seen, event, runId);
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
        id: rowIdOf(runId, 'unknown', seq),
        kind: knownType(event.type) ? 'notice' : 'unknown',
        seq,
        frozen: true,
        // **正文在这里接住**。此前兜底分支只造一个空行，`error.message` 当场蒸发，
        // 随后又被 `rowHasSurface` 滤掉——agent 炸了，屏幕上一个字都没有。
        ...noticeFields(event),
      },
    ],
  };
}

/**
 * 从 `error` / `notice` 里把**给人看的那部分**取出来。
 *
 * 两者的形状不同（`error` 把码与文案裹在 `error` 里，`notice` 摊平在事件上），
 * 但界面要的是同两样：一句话，和一个排障时比文案有用的码。
 *
 * 其余已知事件（`run.started` 这类）没有正文——**它们本来就不该占屏幕**，
 * 信息已经由相位与转录本身表达了。
 */
function noticeFields(event: Record<string, unknown>): Partial<GuiRow> {
  if (event.type === 'error') {
    const error = typeof event.error === 'object' && event.error !== null ? event.error : {};
    const message = (error as { message?: unknown }).message;
    const code = (error as { code?: unknown }).code;
    return {
      status: 'error',
      ...(typeof message === 'string' ? { text: message, preview: message } : {}),
      ...(typeof code === 'string' ? { name: code } : {}),
    };
  }
  if (event.type === 'notice') {
    return {
      ...(typeof event.level === 'string' ? { status: event.level } : {}),
      ...(typeof event.message === 'string' ? { text: event.message, preview: event.message } : {}),
      ...(typeof event.code === 'string' ? { name: event.code } : {}),
    };
  }
  return {};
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
  runId: string | undefined,
): TranscriptState {
  const text = typeof event.message === 'string' ? event.message : '';
  return {
    ...state,
    lastSeq: seq,
    seen,
    rows: [
      ...state.rows,
      {
        id: rowIdOf(runId, 'replay-user', seq),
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
  runId: string | undefined,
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
    id: rowIdOf(runId, kind, seq),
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
  runId: string | undefined,
): TranscriptState {
  const callId = typeof event.callId === 'string' ? event.callId : `tool-${seq}`;
  /*
   * **归组键带上 runId。**
   *
   * `callId` 只在一次响应内唯一：`@topos/core` 的 `chunks.ts` 在提供方不给 id 时
   * 合成 `topos-tool-${index}`，而 index 每一轮都从 0 开始。拿裸 `callId` 归组时，
   * 第二轮的第一个工具调用会直接覆盖第一轮那一行——新调用画在很上面的旧位置，
   * 旧调用的名字和输出被抹掉。`rowIdOf` 给别的行加 runId 前缀正是为了这件事。
   */
  const rowId = `${runId ?? ''}::${callId}`;
  const rows = [...state.rows];
  const index = rows.findIndex((row) => row.kind === 'tool' && row.id === rowId);
  const incoming = typeof event.text === 'string' ? event.text : '';
  const existing = index === -1 ? '' : (rows[index]?.preview ?? '');
  /*
   * **入参字节数不进正文。**
   *
   * 它是一行状态；`preview` 是后续真实输出的累加器。混在一起的后果实测都见到了：
   * 没有输出的工具（`work_update`、`subagent_start`）从头到尾显示「接收入参 0 B」，
   * 有输出的把真输出粘在占位后面。字节数因此进自己的字段，且**只在真的有字节时**
   * 才有值——入参一次给全的工具，`bytes` 恒为 0（帧埋点实测）。
   */
  const pending = event.type === 'tool.pending';
  const bytes = typeof event.bytes === 'number' ? event.bytes : 0;
  const next: GuiRow = {
    id: rowId,
    kind: 'tool',
    // `callId` 保持原样：审批卡片靠它挂到对应的工具行上。
    callId,
    seq,
    frozen: event.type === 'tool.finished',
    // 入参那一帧一个字都不写正文：它没有正文可写。
    preview: pending ? existing : `${existing}${incoming}`.slice(0, 200),
    ...(pending && bytes > 0 ? { argBytes: bytes } : {}),
    detailKind: toolDetailKindOf(event.name),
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
  const blocked = typeof item.blocked === 'object' && item.blocked !== null ? item.blocked : {};
  const blockedKind = (blocked as { kind?: unknown }).kind;
  return {
    id: `task-${item.id}`,
    kind: 'task',
    seq,
    frozen: done,
    preview: item.title,
    ...(typeof item.detail === 'string' ? { text: item.detail } : {}),
    ...(status === undefined ? {} : { status }),
    // 协议已经把这三样发过来了，投影里丢掉它们，界面就再也拿不回来。
    ...(typeof item.assignee === 'string' ? { assignee: item.assignee } : {}),
    ...(typeof item.parentId === 'string' ? { parentId: item.parentId } : {}),
    ...(typeof blockedKind === 'string' ? { blockedKind } : {}),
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

/**
 * 取**末尾**那一窗。
 *
 * 转录此前用的是 `visibleRows(rows, 0, 50)`——窗口钉在开头，于是超过五十行的
 * 对话里，模型后面说的每一个字都不显示，而滚动条还在往下走。新内容长在尾部，
 * 窗口就得在尾部。
 *
 * 与 `visibleRows` 分开而不是改它的默认参数：那一份是"从第几行起取几行"的
 * 通用切片（分页用得上），这一份表达的是"只保留最近的 N 行"，两句话不一样。
 */
export function windowRows(rows: readonly GuiRow[], windowSize: number): readonly GuiRow[] {
  return windowSize >= rows.length ? rows : rows.slice(rows.length - windowSize);
}

export function surfaceRows(rows: readonly GuiRow[]): readonly GuiRow[] {
  return rows.filter(rowHasSurface);
}

export function projectRequestRow(
  row: GuiRow,
  ctx: {
    readonly pendingIds: readonly string[];
    readonly outcomes: Readonly<Record<string, RequestOutcomeEntry>>;
  },
): GuiRow {
  if (row.kind !== 'request') {
    return row;
  }
  const status = requestStatusOf(row, ctx);
  if (status === 'pending') {
    return { ...row, frozen: false, status: 'pending' };
  }
  // 答案值随状态一起投进行里：卡片要显示"用户选了什么"，而它只拿得到这一行。
  const answer = requestOutcomeOf(ctx.outcomes[row.id])?.value;
  return {
    ...row,
    frozen: true,
    ...(status === undefined ? {} : { status }),
    ...(answer === undefined ? {} : { answerValue: answer }),
  };
}

function rowHasSurface(row: GuiRow): boolean {
  if (row.kind === 'request') {
    return true;
  }
  if (row.kind === 'text' || row.kind === 'think') {
    return !row.frozen || (row.text ?? row.preview ?? '').trim() !== '';
  }
  /*
   * **工具行只要存在就看得见**，哪怕一个字节的输出都没有。
   *
   * 此前靠那行「接收入参 N B」占位撑着，占位一去掉，`work_update` 这类没有输出的
   * 调用会整行消失——用户连"它调了什么"都看不到。标题本身就是内容（「任务列表」
   * 「派出专家」），不需要正文来证明自己发生过。
   *
   * 挂在工具行上的审批也靠这一条：宿主行不可见时它挂不上去（`AppTranscript`）。
   */
  if (row.kind === 'tool') {
    return true;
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

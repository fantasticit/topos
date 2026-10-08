/**
 * 视图状态的归约（design D2.5 纪律①与④、D3）。
 *
 * 本文件是整个 TUI 里唯一决定「什么时候一段内容不会再变」的地方，
 * 因此也是**长会话会不会垮**的唯一决定点。判据写死在这里：
 *
 *  1. **`tool-finished` 是工具行的冻结点。** 结局已定，这一行此后不会再变，
 *     立刻移出活跃集合、追加进静态区。
 *  2. **`text-end` 是文本段的冻结点，且是唯一的正常判据。** 协议为文本段提供了
 *     显式的结束信号，界面因此**不再靠"换了 segmentId"去推断**——推断在两种情形下
 *     必然失手：标识缺省时没有线索，而最后一段后面若没有第二段，标识永远不会变。
 *     定位靠**通道**：协议保证同一通道任一时刻至多有一个未结束的段。
 *  3. **异常路径由运行终态兜底。** 请求失败或运行被中止时协议 MAY 不发结束信号，
 *     此时 `run-finished` 冲刷全部活跃段。终态必定到达且恰好到达一次，
 *     所以这条兜底既够用也不会重复触发。
 *  4. **运行收尾时活跃集合必须清空。** 还在飞的工具按 `cancelled` 冻结、
 *     待应答的请求按 `cancelled` 收场——一次运行结束后界面上仍留着"运行中"的行，
 *     是最容易被当成卡死的一种假象。
 *
 * 另外两条防御性判据保留，但它们**不是**正常路径：换了 `segmentId` 却没收到结束信号，
 * 说明对端违反了"一个通道至多一个未结束段"的不变量（或它是增补之前的旧端）；
 * 匿名段撞上工具开始同理。两种情况下都必须冻结旧段而不是把两段话拼成一段。
 *
 * 以及 D3 那条：**工具按 `callId` 分组**。并发工具的事件必然交错，
 * 顺序追加会把两个工具的输出织成乱码；这里改成按 `callId` 定位并就地更新，
 * 输出行数等于并发数而不是事件数。
 */
import { supersededText } from './artifact.js';
import { advanceProgress, sealProgress } from './collapse.js';
import { isReplayRunFinished } from './types.js';
import type {
  ActiveSegment,
  ActiveTool,
  ArtifactPublishedView,
  ArtifactSupersededView,
  FrozenBody,
  FrozenEntry,
  PromptClosedView,
  PromptOpenedView,
  RunFinishedView,
  RunStartedView,
  TextEndView,
  TextView,
  ToolFinishedView,
  ToolPresentationView,
  ToolProgressView,
  ToolStartedView,
  TranscriptState,
  ViewChannel,
  ViewEvent,
} from './types.js';

export const EMPTY_TRANSCRIPT: TranscriptState = Object.freeze({
  runId: undefined,
  sessionId: undefined,
  frozen: Object.freeze([]) as readonly FrozenEntry[],
  activeTools: Object.freeze([]) as readonly ActiveTool[],
  activeSegments: Object.freeze([]) as readonly ActiveSegment[],
  prompt: undefined,
  run: undefined,
  reasoningExpanded: false,
});

/**
 * 进度累积与折叠都在 `collapse.ts`。这里原样转出，是为了让"进度怎么演化"
 * 与"什么时候冻结"仍然可以在同一个模块名下被引用——两者确实是一件事的两半。
 */
export {
  PROGRESS_LIMIT,
  RECENT_LIMIT,
  advanceProgress,
  collapseOutput,
  progressText,
  sealProgress,
} from './collapse.js';
export type { CollapsedOutput, ProgressFacts, ProgressState } from './collapse.js';

/**
 * 冻结项的 id 由一个**只增不减的计数器**生成。
 *
 * 不用 `frozen.length`：续传时同一段内容可能被再次送来，长度会回退式重合，
 * 于是两条不同的内容拿到同一个 key，React 会把它们当成同一项而复用节点。
 */
interface Counters {
  frozenId: number;
  toolOrder: number;
}

export function settledToolKey(runId: string | undefined, callId: string): string {
  return `${runId ?? ''}\u0000${callId}`;
}

/** 归约器持有的、不属于界面状态的簿记。放在状态外，界面因此不会为它重渲染。 */
export interface TranscriptLedger {
  /** 已冻结过的 `runId + callId`：续传重发 `tool-finished` 时据它去重。 */
  readonly settledCalls: Set<string>;
  /** 已收场的请求 id：应答与运行收尾可能各触发一次收场，第二次必须无事发生。 */
  readonly settledPrompts: Set<string>;
  /** 已物化的工具展示快照：可以早于 `tool.started` 到达。 */
  readonly toolPresentations: Map<string, ToolPresentation>;
  /**
   * 已经说过的通知。**持续会话的瞬时区据它去重**（见 `session-model.ts`）。
   *
   * 记在 ledger 而不是界面状态里，是因为它要活得比瞬时区长：瞬时区每轮清空，
   * 而「这个端点不回传缓存写入量」是关于端点的一句话，说一遍就够了——
   * 记在状态里，它会随着每轮清空而重新开口，一场三十轮的对话就说三十遍。
   */
  readonly seenNotices: Set<string>;
  readonly counters: Counters;
}

export function createLedger(): TranscriptLedger {
  return {
    settledCalls: new Set<string>(),
    settledPrompts: new Set<string>(),
    toolPresentations: new Map<string, ToolPresentation>(),
    seenNotices: new Set<string>(),
    counters: { frozenId: 0, toolOrder: 0 },
  };
}

function nextFrozenId(ledger: TranscriptLedger, prefix: string): string {
  ledger.counters.frozenId += 1;
  return `${prefix}-${ledger.counters.frozenId}`;
}

function freeze(
  state: TranscriptState,
  ledger: TranscriptLedger,
  prefix: string,
  body: FrozenBody,
): TranscriptState {
  const entry: FrozenEntry = { id: nextFrozenId(ledger, prefix), body };
  return { ...state, frozen: [...state.frozen, entry] };
}

// ── 文本段 ────────────────────────────────────────────────────────────────

function segmentOf(state: TranscriptState, channel: ViewChannel): ActiveSegment | undefined {
  return state.activeSegments.find((segment) => segment.channel === channel);
}

function withoutChannel(state: TranscriptState, channel: ViewChannel): readonly ActiveSegment[] {
  return state.activeSegments.filter((segment) => segment.channel !== channel);
}

/** 把某个通道的活跃段冻结进静态区。空段直接丢弃——空行没有呈现价值。 */
function freezeSegment(
  state: TranscriptState,
  ledger: TranscriptLedger,
  channel: ViewChannel,
): TranscriptState {
  const segment = segmentOf(state, channel);
  if (segment === undefined) {
    return state;
  }
  const trimmed = { ...state, activeSegments: withoutChannel(state, channel) };
  if (segment.text === '') {
    return trimmed;
  }
  return freeze(trimmed, ledger, 'text', {
    kind: 'text',
    channel,
    text: segment.text,
  });
}

/**
 * 匿名段（对端没给 `messageId`、也没发结束信号）在工具开始时冻结。
 *
 * **这是兜底而不是判据**：正常路径上 `text-end` 早就把它收走了，走到这里说明
 * 对端是增补之前的版本。不留这条，旧端的匿名段会永远赖在活跃区。
 */
function freezeAnonymousSegments(
  state: TranscriptState,
  ledger: TranscriptLedger,
): TranscriptState {
  return state.activeSegments
    .filter((segment) => segment.segmentId === undefined)
    .reduce((acc, segment) => freezeSegment(acc, ledger, segment.channel), state);
}

function applyText(
  state: TranscriptState,
  ledger: TranscriptLedger,
  event: TextView,
): TranscriptState {
  const current = segmentOf(state, event.channel);
  // 标识相同即同一段。两者都缺省时也视作同一段——通道内至多一段未结束，这是协议的不变量。
  const continues = current !== undefined && current.segmentId === event.segmentId;
  if (continues) {
    const merged: ActiveSegment = { ...current, text: current.text + event.text };
    return { ...state, activeSegments: [...withoutChannel(state, event.channel), merged] };
  }
  // 走到这里说明上一段没收到结束信号就来了新段：对端违反了不变量，或它是旧端。
  // 无论哪种，都必须把旧段冻掉——两段话拼成一段，比多一次冻结糟得多。
  const frozen = freezeSegment(state, ledger, event.channel);
  const started: ActiveSegment = {
    segmentId: event.segmentId,
    channel: event.channel,
    text: event.text,
  };
  return { ...frozen, activeSegments: [...frozen.activeSegments, started] };
}

/**
 * 显式结束一段文本。
 *
 * **只认通道，不校验标识**：协议明说标识可以缺省、且缺省时结束信号仍须可用，
 * 拿标识当准入条件就等于把这条保证作废。标识只是归档线索。
 */
function applyTextEnd(
  state: TranscriptState,
  ledger: TranscriptLedger,
  event: TextEndView,
): TranscriptState {
  return freezeSegment(state, ledger, event.channel);
}

// ── 工具行 ────────────────────────────────────────────────────────────────

function applyToolStarted(
  state: TranscriptState,
  ledger: TranscriptLedger,
  event: ToolStartedView,
): TranscriptState {
  const withText = freezeAnonymousSegments(state, ledger);
  const runId = event.runId ?? state.runId;
  const presentation = ledger.toolPresentations.get(settledToolKey(runId, event.callId));
  const subjectInput = event.subjectInput ?? undefined;
  const input = subjectInput === undefined ? {} : { subjectInput };
  const detail = detailWith(presentation, subjectInput, event.detail);
  // 同一个 callId 重复开始（续传重发）：更新已有那一行，绝不再追加一行。
  const existing = withText.activeTools.find(
    (tool) => tool.callId === event.callId && tool.runId === runId,
  );
  if (existing !== undefined) {
    const updated: ActiveTool = {
      ...existing,
      name: presentation?.identity.title ?? event.name,
      category: event.category,
      detail,
      ...input,
    };
    return {
      ...withText,
      activeTools: withText.activeTools.map((tool) =>
        tool.callId === event.callId && tool.runId === runId ? updated : tool,
      ),
    };
  }
  // 已经结算过的调用不复活：续传把 started 补发回来，而它的 finished 我们早收过了。
  if (ledger.settledCalls.has(settledToolKey(runId, event.callId))) {
    return withText;
  }
  ledger.counters.toolOrder += 1;
  const line: ActiveTool = {
    runId,
    callId: event.callId,
    name: presentation?.identity.title ?? event.name,
    category: event.category,
    detail,
    ...input,
    progress: undefined,
    progressTail: '',
    outputLines: 0,
    outputRecent: [],
    order: ledger.counters.toolOrder,
  };
  return { ...withText, activeTools: [...withText.activeTools, line] };
}

/**
 * 进度增量落到对应的活跃行上。
 *
 * 找不到那一行就**丢弃**：要么这次调用已经结束（那一行在静态区，改不得），
 * 要么我们从没见过它的开始（续传中途接上）。两种情况下凭空造一行"运行中"，
 * 都是在界面上编造一个不存在的事实。
 */
function applyToolProgress(state: TranscriptState, event: ToolProgressView): TranscriptState {
  const runId = event.runId ?? state.runId;
  const active = state.activeTools.find(
    (tool) => tool.callId === event.callId && tool.runId === runId,
  );
  if (active === undefined) {
    return state;
  }
  const next = advanceProgress(
    {
      line: active.progress,
      tail: active.progressTail,
      lines: active.outputLines,
      recent: active.outputRecent,
    },
    event.text,
  );
  if (next.line === active.progress && next.tail === active.progressTail) {
    return state;
  }
  return {
    ...state,
    activeTools: state.activeTools.map((tool) =>
      tool.callId === event.callId && tool.runId === runId
        ? {
            ...tool,
            progress: next.line,
            progressTail: next.tail,
            outputLines: next.lines,
            outputRecent: next.recent,
          }
        : tool,
    ),
  };
}

/** 收尾时把这次调用的输出封盘：残段并进来，行数与近期尾巴定格。 */
function sealedOutput(active: ActiveTool | undefined): {
  outputLines: number;
  outputRecent: readonly string[];
} {
  const sealed = sealProgress({
    line: active?.progress,
    tail: active?.progressTail ?? '',
    lines: active?.outputLines ?? 0,
    recent: active?.outputRecent ?? [],
  });
  return { outputLines: sealed.lines, outputRecent: sealed.recent };
}

function applyToolFinished(
  state: TranscriptState,
  ledger: TranscriptLedger,
  event: ToolFinishedView,
): TranscriptState {
  const runId = event.runId ?? state.runId;
  const key = settledToolKey(runId, event.callId);
  // 幂等：这一行已经冻结过了，续传再送一次不得产出第二条。
  if (ledger.settledCalls.has(key)) {
    return state;
  }
  const active = state.activeTools.find(
    (tool) => tool.callId === event.callId && tool.runId === runId,
  );
  ledger.settledCalls.add(key);
  const trimmed = {
    ...state,
    activeTools: state.activeTools.filter(
      (tool) => tool.callId !== event.callId || tool.runId !== runId,
    ),
  };
  // 没见过对应的 started（断线续传时很常见）：协议在 finished 上重复带了 kind
  // **与 name**，正是为了让这一行仍然渲染得出来——先前只重复了 kind，
  // 于是续传后的收尾行只能退回显示一串对人毫无意义的调用标识。
  // 本地记着的名字优先：它与收尾事件必然一致，而优先本地这一条同时保证了
  // 「开始那一行与收尾那一行写的是同一个名字」。
  const presentation = ledger.toolPresentations.get(key);
  ledger.toolPresentations.delete(key);
  return freeze(trimmed, ledger, 'tool', {
    kind: 'tool',
    runId,
    callId: event.callId,
    name: presentation?.identity.title ?? active?.name ?? event.name ?? event.callId,
    category: active?.category ?? event.category,
    outcome: event.outcome,
    durationMs: event.durationMs,
    detail: event.detail ?? active?.detail,
    // 折叠所需的两件事随行一起冻结：**行数**（隐藏了多少）与**近期尾巴**（展开看什么）。
    // 两者都有界，因此静态区的一项仍然是常数大小，与那条命令吐了多少行无关。
    // 收尾时把没换行的残段并进来——最后一行常常正是最要紧的那一行。
    ...sealedOutput(active),
  });
}

function applyToolPresentation(
  state: TranscriptState,
  ledger: TranscriptLedger,
  event: ToolPresentationView,
): TranscriptState {
  const runId = event.runId ?? state.runId;
  const key = settledToolKey(runId, event.callId);
  if (ledger.settledCalls.has(key)) {
    return state;
  }
  const presentation = {
    identity: event.identity,
    ...(event.subjectOf === undefined ? {} : { subjectOf: event.subjectOf }),
  };
  ledger.toolPresentations.set(key, presentation);
  const current = state.activeTools.find(
    (tool) => tool.runId === runId && tool.callId === event.callId,
  );
  if (current === undefined) {
    return state;
  }
  return {
    ...state,
    activeTools: state.activeTools.map((tool) =>
      tool === current
        ? {
            ...tool,
            name: event.identity.title,
            detail: detailWith(presentation, tool.subjectInput, tool.detail),
          }
        : tool,
    ),
  };
}

/** 账本里记着的一份回执：身份 + 可选的摘要规格（已由翻译层绑成纯函数）。 */
interface ToolPresentation {
  readonly identity: ToolPresentationView['identity'];
  readonly subjectOf?: ((input: unknown) => string | undefined) | undefined;
}

/**
 * 这一行该摆的入参摘要。
 *
 * owner 声明了规格、且入参已记录：只听规格，算不出就是没有——与 App 同一条规矩。
 * 入参还没到（`tool.pending` 那一档的字节数行）时沿用原值，不把进度行冲掉。
 */
function detailWith(
  presentation: ToolPresentation | undefined,
  subjectInput: unknown,
  fallback: string | undefined,
): string | undefined {
  return presentation?.subjectOf === undefined || subjectInput === undefined
    ? fallback
    : presentation.subjectOf(subjectInput);
}

// ── 产出（`topos-artifacts` tasks 9.3） ───────────────────────────────────

/**
 * 一件产出冻结成一项。
 *
 * 它天生就是冻结的：产物是**快照**，发布那一刻起内容与元数据都不再变，
 * 因此没有任何理由让它在活跃区里占一个每帧重绘的位置。
 */
function applyArtifactPublished(
  state: TranscriptState,
  ledger: TranscriptLedger,
  event: ArtifactPublishedView,
): TranscriptState {
  return freeze(state, ledger, 'artifact', {
    kind: 'artifact',
    id: event.id,
    name: event.name,
    category: event.category,
    bytes: event.bytes,
    labels: event.labels,
    excerpt: event.excerpt,
  });
}

/**
 * 取代关系落成一条通知，而不是回头改那条产出行。
 *
 * 改不得：产出行已经在静态区里，往回改它就等于承认静态区还会变，纪律①当场作废。
 * 也不能丢——"我明明看见产出了 v1，怎么资料库里只有 v2"是一个没人答得上来的问题，
 * 而答案本来就在事件流里。
 */
function applyArtifactSuperseded(
  state: TranscriptState,
  ledger: TranscriptLedger,
  event: ArtifactSupersededView,
): TranscriptState {
  return freeze(state, ledger, 'note', {
    kind: 'note',
    level: 'info',
    text: supersededText(event.id, event.by),
    code: undefined,
  });
}

// ── 应答（tasks 第 4 节） ─────────────────────────────────────────────────

function applyPromptOpened(state: TranscriptState, event: PromptOpenedView): TranscriptState {
  return { ...state, prompt: event.prompt };
}

/**
 * 一次应答有了结局：从活跃区移走，冻结成一条可回看的记录。
 *
 * `settledPrompts` 去重的理由很具体：应答送出后运行收尾也会来收一次场，
 * 没有去重就会留下两条互相矛盾的记录（"已允许"后面跟一条"已取消"）。
 */
function applyPromptClosed(
  state: TranscriptState,
  ledger: TranscriptLedger,
  event: PromptClosedView,
): TranscriptState {
  if (ledger.settledPrompts.has(event.id)) {
    return state;
  }
  const active = state.prompt;
  if (active === undefined || active.id !== event.id) {
    return state;
  }
  ledger.settledPrompts.add(event.id);
  return freeze({ ...state, prompt: undefined }, ledger, 'prompt', {
    kind: 'prompt',
    id: active.id,
    body: active.body,
    outcome: event.outcome,
    detail: event.detail,
  });
}

// ── 运行起止 ──────────────────────────────────────────────────────────────

function applyRunStarted(state: TranscriptState, event: RunStartedView): TranscriptState {
  return { ...state, runId: event.runId, sessionId: event.sessionId };
}

function applyRunFinished(
  state: TranscriptState,
  ledger: TranscriptLedger,
  event: RunFinishedView,
): TranscriptState {
  // 还在飞的工具按"被取消"冻结：留着"运行中"的行不动，看起来就是卡死。
  const globalFinish = isReplayRunFinished(event);
  const finishingTools = state.activeTools.filter(
    (tool) => globalFinish || tool.runId === (event.runId ?? state.runId),
  );
  const settled = finishingTools.reduce(
    (acc, tool) =>
      applyToolFinished(acc, ledger, {
        kind: 'tool-finished',
        runId: tool.runId,
        callId: tool.callId,
        name: tool.name,
        category: tool.category,
        outcome: 'cancelled',
        durationMs: undefined,
        detail: undefined,
      }),
    state,
  );
  // 异常路径的兜底：没收到结束信号的文本段在这里冲刷掉（协议明说终态兜底）。
  const flushed = settled.activeSegments.reduce(
    (acc, segment) => freezeSegment(acc, ledger, segment.channel),
    settled,
  );
  const closed =
    flushed.prompt === undefined
      ? flushed
      : applyPromptClosed(flushed, ledger, {
          kind: 'prompt-closed',
          id: flushed.prompt.id,
          outcome: 'cancelled',
          detail: undefined,
        });
  const presentationPrefix = `${event.runId ?? state.runId ?? ''}\u0000`;
  for (const key of ledger.toolPresentations.keys()) {
    if (globalFinish || key.startsWith(presentationPrefix)) {
      ledger.toolPresentations.delete(key);
    }
  }
  return { ...closed, run: event };
}

/**
 * 归约一个视图事件。
 *
 * **纯函数 + 一个显式的簿记对象**：状态可比对、可快照，而"哪些 callId 已结算"
 * 这类不该触发重渲染的东西留在 ledger 里。
 */
export function reduceTranscript(
  state: TranscriptState,
  event: ViewEvent,
  ledger: TranscriptLedger,
): TranscriptState {
  switch (event.kind) {
    case 'run-started':
      return applyRunStarted(state, event);
    case 'text':
      return applyText(state, ledger, event);
    case 'text-end':
      return applyTextEnd(state, ledger, event);
    case 'tool-started':
      return applyToolStarted(state, ledger, event);
    case 'tool-progress':
      return applyToolProgress(state, event);
    case 'tool-finished':
      return applyToolFinished(state, ledger, event);
    case 'tool-presentation':
      return applyToolPresentation(state, ledger, event);
    case 'artifact-published':
      return applyArtifactPublished(state, ledger, event);
    case 'artifact-superseded':
      return applyArtifactSuperseded(state, ledger, event);
    case 'note':
      // 通知天生就是冻结的：它描述一个已经发生的事实，不会被后续事件改写。
      return freeze(state, ledger, 'note', {
        kind: 'note',
        level: event.level,
        text: event.text,
        code: event.code,
      });
    case 'prompt-opened':
      return applyPromptOpened(state, event);
    case 'prompt-closed':
      return applyPromptClosed(state, ledger, event);
    case 'run-finished':
      return applyRunFinished(state, ledger, event);
    default:
      return state;
  }
}

/**
 * 批内合并同一次调用的相邻进度增量（**渲染侧节流**）。
 *
 * 协议明说节流不在协议层做，责任在发送侧或渲染侧——这里就是渲染侧那一半。
 * 按帧合并已经把"提交次数"降到每帧一次，但一个窗口里仍可能积压上千条进度，
 * 每条都要走一遍归约、造一个新状态对象。合并相邻的同 `callId` 进度之后，
 * 一条命令刷屏在一帧里只留下**一次**归约。
 *
 * 只合并**相邻**的：中间隔着别的事件时不跨过去，顺序语义因此原样保留。
 */
export function compactProgress(events: readonly ViewEvent[]): readonly ViewEvent[] {
  const out: ViewEvent[] = [];
  for (const event of events) {
    const previous = out[out.length - 1];
    if (
      event.kind === 'tool-progress' &&
      previous !== undefined &&
      previous.kind === 'tool-progress' &&
      previous.runId === event.runId &&
      previous.callId === event.callId
    ) {
      out[out.length - 1] = { ...previous, text: previous.text + event.text };
      continue;
    }
    out.push(event);
  }
  return out;
}

/** 批量归约。按帧合并后一次性提交整批，就是走这里。 */
export function reduceAll(
  state: TranscriptState,
  events: readonly ViewEvent[],
  ledger: TranscriptLedger,
): TranscriptState {
  return compactProgress(events).reduce(
    (acc, event) => reduceTranscript(acc, event, ledger),
    state,
  );
}

/** 活跃工具的稳定顺序：按进入活跃集合的先后，而**不是**按事件到达顺序。 */
export function orderedActiveTools(state: TranscriptState): readonly ActiveTool[] {
  return [...state.activeTools].sort((a, b) => a.order - b.order);
}

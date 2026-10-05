/**
 * 跨轮次的归约（design D4：**已完成的轮次整体进静态区**）。
 *
 * 单轮的归约（`model.ts`）已经保证了"一次运行收尾时活跃集合清空"。持续会话多出来的
 * 那一步在这里：**一轮的两端也要冻结**——用户说的那句话，以及这一轮的收尾摘要。
 *
 * 不做这一步的后果很具体：运行摘要会赖在活跃区，第二轮开始时它要么被下一轮覆盖
 * （上一轮的结局就此消失），要么与新内容并存；而用户说过的话根本不在界面状态里，
 * 于是"回看这一轮问的是什么"只能靠终端的滚动缓冲碰运气。
 *
 * 由此，**几百轮之后活跃集合仍然为空，冻结集合的数量与轮次成正比**——这不是一句
 * 期望，它是本文件唯一要证明的事（见 `test/render/session-model.test.ts`）。
 *
 * 会话级的几个累计量也在这里，且刻意只留**和**不留明细：明细随轮数线性增长，
 * 而状态栏与 `/context` 要的只有一个数。真要看明细，会话日志里逐条都在。
 */
import { EXCERPT_LINES, excerptLineCount } from './artifact.js';
import { reduceTranscript, settledToolKey } from './model.js';
import type { TranscriptLedger } from './model.js';
import type {
  FrozenArtifact,
  FrozenBody,
  FrozenEntry,
  FrozenTool,
  NoteLevel,
  NoteView,
  RunSummary,
  TranscriptState,
  TransientNotice,
  ViewEvent,
} from './types.js';

/**
 * 一轮的开始与结束，以及一条命令回执。**它们不是协议事件**，是界面自己的记法。
 *
 * `receipt` 与协议的 `note` 分成两种事件，而不是同一种加个标志位——因为**两者的
 * 归属不同**，而归属正是本模块要判定的东西：
 *
 *  - **回执是对用户刚刚那个动作的答复**（`/help` 的清单、`/new` 的归档回执）。
 *    它与模型的回答处在同一个位置上：用户要能往回翻。所以它进对话流。
 *  - **通知是端点或链路的一句旁白**，与用户刚做的事无关。它进瞬时区。
 *
 * 合成一种的后果是具体的：要么 `/help` 的十行清单在下一句话时消失，
 * 要么那条两百字的补零提醒糊回对话流里去——两头都不能要。
 */
export type TurnEvent =
  | { readonly kind: 'turn-started'; readonly prompt: string }
  | { readonly kind: 'turn-ended' }
  | { readonly kind: 'receipt'; readonly level: NoteLevel; readonly text: string };

export type ReplEvent = ViewEvent | TurnEvent;

/**
 * 瞬时区同时挂着的通知条数上限。
 *
 * 有上限不是排版偏好：瞬时区在输入框**上方**，它长高多少，输入框与状态栏就
 * 被顶走多少——而那两样是屏幕上唯一不该动的东西。
 */
export const NOTICE_LIMIT = 3;

const ZERO: RunSummary = {
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  turns: 0,
  wallMs: 0,
};

export interface ReplViewState {
  readonly transcript: TranscriptState;
  /** 已开始的轮数（用户说过几句话）。 */
  readonly rounds: number;
  /** 累计用量。**四项分列**：缓存读写计价不同，合并后无法归因成本。 */
  readonly usage: RunSummary;
  /**
   * 写入类工具成功执行的次数（按调用去重）。
   *
   * **它叫"写入次数"而不是"改动文件数"，这个区别是认真的**：协议明说工具入参的
   * 形状由工具自定、原样透传，界面不解析它，因此我们数得出"发生了几次写入"，
   * 数不出"落在几个文件上"。把它叫成文件数，状态栏就会在一次改十个文件的调用上
   * 报 1——一个看起来精确的错数字，比一个诚实的近似糟得多。
   */
  readonly writes: number;
  /** 当前有没有一轮在跑。运行中的状态指示看它。 */
  readonly running: boolean;
  /** 最近一条被折叠的工具输出。**展开面板要显示的就是它**，不必回扫静态区。 */
  readonly lastCollapsed: FrozenTool | undefined;
  /** 最近一条摘录被截断的产出。与 `lastCollapsed` 互斥：谁后冻结谁占 Ctrl+O。 */
  readonly lastArtifact: FrozenArtifact | undefined;
  /**
   * 瞬时区当前挂着的通知。**它不在 `transcript` 里**，这一点是结构性的：
   * `transcript.frozen` 是静态区，进去的东西再也不会走；通知必须走得掉。
   */
  readonly notices: readonly TransientNotice[];
}

export function emptyReplView(transcript: TranscriptState): ReplViewState {
  return {
    transcript,
    rounds: 0,
    usage: ZERO,
    writes: 0,
    running: false,
    lastCollapsed: undefined,
    lastArtifact: undefined,
    notices: [],
  };
}

function plus(left: RunSummary, right: RunSummary): RunSummary {
  return {
    inputTokens: left.inputTokens + right.inputTokens,
    outputTokens: left.outputTokens + right.outputTokens,
    cacheReadTokens: left.cacheReadTokens + right.cacheReadTokens,
    cacheWriteTokens: left.cacheWriteTokens + right.cacheWriteTokens,
    turns: left.turns + right.turns,
    wallMs: left.wallMs + right.wallMs,
    // 不求和：它说的是"最近一次请求有多大"，取新的那个（`RunSummary` 上写着为什么）。
    ...latestPeakOf(left, right),
  };
}

function latestPeakOf(left: RunSummary, right: RunSummary): { peakInputTokens?: number } {
  const peak = right.peakInputTokens ?? left.peakInputTokens;
  return peak === undefined ? {} : { peakInputTokens: peak };
}

/** 追加一条冻结项。id 由归约器共用的那个只增计数器生成，因此永不重复。 */
function freeze(
  transcript: TranscriptState,
  ledger: TranscriptLedger,
  prefix: string,
  body: FrozenBody,
): TranscriptState {
  ledger.counters.frozenId += 1;
  const entry: FrozenEntry = { id: `${prefix}-${ledger.counters.frozenId}`, body };
  return { ...transcript, frozen: [...transcript.frozen, entry] };
}

/**
 * 一轮开始。
 *
 * 用户那句话**立刻**冻结：它从写下的那一刻起就不会再变，没有任何理由让它在
 * 活跃区里等着这一轮跑完。这也是界面上"输入块"能一直留在滚动缓冲里的原因。
 */
function startTurn(state: ReplViewState, ledger: TranscriptLedger, prompt: string): ReplViewState {
  const transcript = freeze(state.transcript, ledger, 'turn', {
    kind: 'turn',
    role: 'prompt',
    text: prompt,
    outcome: undefined,
    summary: undefined,
  });
  return {
    ...state,
    // 上一轮的收尾摘要在上一轮结束时就已经冻结了，这里把活跃位清空，
    // 免得新一轮开头还挂着旧一轮的结局。
    transcript: { ...transcript, run: undefined },
    rounds: state.rounds + 1,
    running: true,
    // 瞬时区跟着一起清：上一轮的旁白说的是上一轮的事，留到下一轮就成了误导。
    notices: [],
  };
}

/** 通知的去重键。同一条 = 同级别、同码、同正文。 */
function noticeKey(event: NoteView): string {
  return `${event.level}|${event.code ?? ''}|${event.text}`;
}

/**
 * 一条通知进**瞬时区**。
 *
 * 三件事在这一个函数里同时成立，且都不是顺带的：
 *
 *  1. **`transcript` 一个字都不改**——返回值里它是同一个引用，因此静态区的比对
 *     不会认为有新东西，ink 不会为它提交任何一项。
 *  2. **同一条只说一次**（`ledger.seenNotices`）。端点每轮都发同一句补零提醒，
 *     说三十遍等于没说。
 *  3. **条数有界**。瞬时区在输入框上方，它长高多少输入框就被顶走多少。
 */
function pushNotice(
  state: ReplViewState,
  ledger: TranscriptLedger,
  event: NoteView,
): ReplViewState {
  const key = noticeKey(event);
  if (ledger.seenNotices.has(key)) {
    return state;
  }
  ledger.seenNotices.add(key);
  const notice: TransientNotice = {
    key,
    level: event.level,
    text: event.text,
    code: event.code,
  };
  return { ...state, notices: [...state.notices, notice].slice(-NOTICE_LIMIT) };
}

/**
 * 一轮结束：**把收尾摘要也冻进静态区**，活跃区因此回到空。
 *
 * 没有终态的那一轮（链路断了、起运行就失败）同样要冻一条——它是"这一轮到此为止"
 * 的唯一痕迹，缺了它，界面上两轮的内容会连成一片。
 */
function endTurn(state: ReplViewState, ledger: TranscriptLedger): ReplViewState {
  if (!state.running) {
    return state;
  }
  const run = state.transcript.run;
  const transcript = freeze(state.transcript, ledger, 'turn', {
    kind: 'turn',
    role: 'outcome',
    text: '',
    outcome: run?.outcome,
    summary: run?.summary,
  });
  return {
    ...state,
    transcript: { ...transcript, run: undefined },
    usage: run === undefined ? state.usage : plus(state.usage, run.summary),
    running: false,
  };
}

/** 刚冻结的那一项若可展开（长工具输出 / 长产出摘录），记下它供 Ctrl+O。 */
function trackCollapsed(before: TranscriptState, after: ReplViewState): ReplViewState {
  if (after.transcript.frozen.length === before.frozen.length) {
    return after;
  }
  const body = after.transcript.frozen[after.transcript.frozen.length - 1]?.body;
  if (body === undefined) {
    return after;
  }
  if (body.kind === 'tool' && body.outputLines > 1) {
    return { ...after, lastCollapsed: body, lastArtifact: undefined };
  }
  if (body.kind === 'artifact' && excerptLineCount(body.excerpt) > EXCERPT_LINES) {
    return { ...after, lastArtifact: body, lastCollapsed: undefined };
  }
  return after;
}

/**
 * 归约一个事件。轮次事件自己处理，其余原样交给单轮归约器。
 *
 * **两者共用同一个 `ledger`**，因此冻结项的 id 在整场会话里唯一：换一个计数器，
 * 第二轮的第一项就会与第一轮的第一项撞 key，而 React 会把它们当成同一项复用节点。
 */
export function reduceRepl(
  state: ReplViewState,
  event: ReplEvent,
  ledger: TranscriptLedger,
): ReplViewState {
  if (event.kind === 'turn-started') {
    return startTurn(state, ledger, event.prompt);
  }
  if (event.kind === 'turn-ended') {
    return endTurn(state, ledger);
  }
  // **通知绝不进对话流**（design D4 第 4 条）：它落在瞬时区，不写历史、不参与冻结。
  if (event.kind === 'note') {
    return pushNotice(state, ledger, event);
  }
  // 回执反过来：它是对用户那个动作的答复，与模型的回答同一个位置，进静态区。
  if (event.kind === 'receipt') {
    const transcript = freeze(state.transcript, ledger, 'note', {
      kind: 'note',
      level: event.level,
      text: event.text,
      code: undefined,
    });
    return { ...state, transcript };
  }
  // 去重发生在单轮归约器里（`settledCalls`），因此这个判断必须**赶在它之前**问：
  // 续传重发的 `tool-finished` 不该让写入次数涨第二次。
  const wrote =
    event.kind === 'tool-finished' &&
    event.category === 'write' &&
    event.outcome === 'ok' &&
    !ledger.settledCalls.has(settledToolKey(event.runId ?? state.transcript.runId, event.callId));
  const transcript = reduceTranscript(state.transcript, event, ledger);
  if (transcript === state.transcript && !wrote) {
    return state;
  }
  return trackCollapsed(state.transcript, {
    ...state,
    transcript,
    writes: state.writes + (wrote ? 1 : 0),
  });
}

/**
 * 批内合并同一次调用的相邻进度增量（**渲染侧节流**，同 `model.ts` 的那一半）。
 *
 * 这里另写一遍而不是复用，是因为它吃的是 `ReplEvent`：轮次事件夹在中间时不许
 * 跨过去合并——顺序语义原样保留，才不会出现"这一轮的进度并进了上一轮"。
 */
function compactReplEvents(events: readonly ReplEvent[]): readonly ReplEvent[] {
  const out: ReplEvent[] = [];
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

export function reduceReplAll(
  state: ReplViewState,
  events: readonly ReplEvent[],
  ledger: TranscriptLedger,
): ReplViewState {
  return compactReplEvents(events).reduce((acc, event) => reduceRepl(acc, event, ledger), state);
}

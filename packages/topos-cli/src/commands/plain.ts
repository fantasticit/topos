/**
 * 非交互模式的纯文本输出。
 *
 * 与 TUI **共用同一份视图事件**，只是排版方式不同：没有静态区、没有活跃区，
 * 每条事件就是一行、写完就走。这不是"简化版界面"，而是管道对面那个消费者
 * 真正需要的形态——它要的是可 grep 的行，不是会被重绘覆盖的画面。
 *
 * 一条规矩：**结局的措辞不许合并**。「不可用」与「拒绝」在这里必须是两句不同的话，
 * 否则非交互模式下的用户会以为自己（或某条策略）否决了什么，从而去改一个
 * 根本不存在的决定。
 */
import { artifactHeadline, supersededText } from '../render/artifact.js';
import {
  ARTIFACT_BADGE,
  BOUNDARY_LABELS,
  NOTE_BADGES,
  PROMPT_BADGES,
  RUN_BADGES,
  TOOL_BADGES,
  badgeSymbol,
} from '../render/theme.js';
import { isReplayRunFinished } from '../render/types.js';
import type { ViewEvent } from '../render/types.js';

function toolKey(runId: string | undefined, callId: string): string {
  return `${runId ?? ''}\u0000${callId}`;
}

function clearRunEntries(
  entries: Iterable<string>,
  runId: string | undefined,
  remove: (key: string) => void,
): void {
  const prefix = `${runId ?? ''}\u0000`;
  for (const key of entries) {
    if (key.startsWith(prefix)) {
      remove(key);
    }
  }
}

function withDetail(head: string, detail: string | undefined): string {
  return detail === undefined || detail === '' ? head : `${head}  ${detail}`;
}

function flushTextBuffer(
  buffers: Map<string, string>,
  channel: string,
  write: (line: string) => void,
): void {
  const text = buffers.get(channel) ?? '';
  buffers.delete(channel);
  if (channel === 'answer' && text !== '') {
    write(text);
  }
}

/**
 * 正文是多行时，附注**另起一行**。
 *
 * `withDetail` 用两个空格把附注贴在 `head` 末尾，而 `head` 只有一行时那个末尾就是
 * 整条的末尾。子代理的报告是全仓第一条多行 note（`view/translate.ts` 原样透传报告
 * 正文），贴在末尾等于把 `subagent.report` 这个码粘在结论最后一行的行尾，读起来像
 * 结论的一部分。
 *
 * **另起一行有先例**：`artifact-published` 的取回命令就是这么摆的，理由一样——
 * 管道对面那个人要整行复制走，与别的东西拼在同一行就复制不成。缩进也照抄它那三格。
 */
function withDetailBelow(head: string, detail: string | undefined): string {
  return detail === undefined || detail === '' ? head : `${head}\n   ${detail}`;
}

function toolFinishedLine(
  event: Extract<ViewEvent, { kind: 'tool-finished' }>,
  ascii: boolean,
  includeName = true,
): string {
  const badge = TOOL_BADGES[event.outcome];
  const duration = event.durationMs === undefined ? '' : ` ${event.durationMs}ms`;
  const name = includeName ? ` ${event.name ?? event.callId}` : '';
  return withDetail(`${badgeSymbol(badge, ascii)}${name} ${badge.label}${duration}`, event.detail);
}

/**
 * 一条视图事件对应的行。返回 `undefined` 表示"这条不值得占一行"。
 *
 * 文本增量不逐条打印：非交互模式下每个增量一行会把一段话拆成几百行。
 * 整段文本在**结束信号**到达时一次性打印——这正是显式结束信号带来的好处，
 * 增补之前只能靠推断，因而只能逐条打。
 */
export function plainLine(event: ViewEvent, ascii: boolean): string | undefined {
  switch (event.kind) {
    case 'tool-started':
      return withDetail(`▶ ${event.name}`, event.detail);
    case 'tool-progress':
      return `  › ${event.text.replace(/\s+$/u, '')}`;
    case 'tool-finished':
      // 收尾行上的工具名**直接来自事件**：`tool.finished` 现在与 `kind` 一样
      // 重复携带 `name`。此前只能由打印器按 `callId` 自己记一张表，而续传后
      // 才接进来的消费者压根没见过 `tool.started`，那张表必然是空的——
      // 于是收尾行退化成一串 `call_00_xxxx`。名字缺席（老发送端）时才回落到标识。
      return toolFinishedLine(event, ascii);
    case 'artifact-published': {
      return `${badgeSymbol(ARTIFACT_BADGE, ascii)} ${ARTIFACT_BADGE.label}  ${artifactHeadline(
        event.name,
        event.bytes,
      )}`;
    }
    case 'artifact-superseded':
      return `${badgeSymbol(NOTE_BADGES.info, ascii)} ${supersededText(event.id, event.by)}`;
    case 'note': {
      const badge = NOTE_BADGES[event.level];
      const head = `${badgeSymbol(badge, ascii)} ${event.text}`;
      // 单行正文的形态一字不变（既有的每一条通知都是单行）；多行的把码挪到自己那一行。
      return event.text.includes('\n')
        ? withDetailBelow(head, event.code)
        : withDetail(head, event.code);
    }
    case 'prompt-opened': {
      const body = event.prompt.body;
      return body.kind === 'approval'
        ? `? 需要确认：${BOUNDARY_LABELS[body.boundary.kind]} ${body.boundary.subject}`
        : `? ${body.question}`;
    }
    case 'prompt-closed': {
      const badge = PROMPT_BADGES[event.outcome];
      return withDetail(`${badgeSymbol(badge, ascii)} ${badge.label}`, event.detail);
    }
    case 'run-finished': {
      const badge = RUN_BADGES[event.outcome];
      return withDetail(
        `${badgeSymbol(badge, ascii)} ${badge.label} · ${event.summary.turns} 轮 · ` +
          `入 ${event.summary.inputTokens} / 出 ${event.summary.outputTokens} · ` +
          `${event.summary.wallMs}ms`,
        event.detail,
      );
    }
    default:
      return undefined;
  }
}

export interface PlainPrinter {
  handle(event: ViewEvent): void;
}

type ToolStarted = Extract<ViewEvent, { kind: 'tool-started' }>;
type ToolBoundary = Extract<ViewEvent, { kind: 'tool-started' | 'tool-finished' }>;

interface PlainState {
  readonly buffers: Map<string, string>;
  readonly presentations: Map<string, PlainPresentation>;
  readonly pendingStarts: Map<string, ToolStarted>;
  readonly announcedStarts: Map<string, ToolStarted>;
  readonly announcedPresentations: Set<string>;
  readonly settledTools: Set<string>;
  readonly observedToolRunIds: Set<string | undefined>;
  runId: string | undefined;
}

/** 一份回执在纯文本模式里留下的东西：标题 + 可选的摘要规格（翻译层已绑成纯函数）。 */
interface PlainPresentation {
  readonly title: string;
  readonly subjectOf?: ((input: unknown) => string | undefined) | undefined;
}

/** owner 规格存在且入参已记录：开始行的摘要只听规格（与 App、富渲染同一条规矩）。 */
function subjectDetail(presentation: PlainPresentation, event: ToolBoundary): string | undefined {
  return event.kind === 'tool-started' &&
    presentation.subjectOf !== undefined &&
    event.subjectInput !== undefined
    ? presentation.subjectOf(event.subjectInput)
    : event.detail;
}

function presentedTool<T extends ToolBoundary>(state: PlainState, event: T): T {
  const presentation = state.presentations.get(toolKey(event.runId ?? state.runId, event.callId));
  return presentation === undefined
    ? event
    : { ...event, name: presentation.title, detail: subjectDetail(presentation, event) };
}

function flushStart(
  state: PlainState,
  key: string,
  write: (line: string) => void,
  ascii: boolean,
): void {
  const event = state.pendingStarts.get(key);
  if (event === undefined) {
    return;
  }
  state.pendingStarts.delete(key);
  const line = plainLine(presentedTool(state, event), ascii);
  if (line !== undefined) {
    write(line);
    state.announcedStarts.set(key, event);
    if (state.presentations.has(key)) {
      state.announcedPresentations.add(key);
    }
  }
}

function flushRunStarts(
  state: PlainState,
  runId: string | undefined,
  write: (line: string) => void,
  ascii: boolean,
): void {
  const prefix = `${runId ?? ''}\u0000`;
  for (const key of [...state.pendingStarts.keys()]) {
    if (key.startsWith(prefix)) {
      flushStart(state, key, write, ascii);
    }
  }
}

function scheduleStartFlush(
  state: PlainState,
  key: string,
  event: ToolStarted,
  write: (line: string) => void,
  ascii: boolean,
): void {
  // 同一同步批次给 receipt 一次覆盖通用标题的机会；最迟到微任务末尾必须落行。
  // 事件对象校验也隔开 run 清理前遗留的回调与清理后复用同 key 的新调用。
  queueMicrotask(() => {
    if (state.pendingStarts.get(key) === event) {
      flushStart(state, key, write, ascii);
    }
  });
}

function captureToolStart(
  state: PlainState,
  event: ViewEvent,
  write: (line: string) => void,
  ascii: boolean,
): boolean {
  if (event.kind === 'tool-presentation') {
    const eventRunId = event.runId ?? state.runId;
    const key = toolKey(eventRunId, event.callId);
    state.observedToolRunIds.add(eventRunId);
    if (!state.settledTools.has(key)) {
      const presentation = {
        title: event.identity.title,
        ...(event.subjectOf === undefined ? {} : { subjectOf: event.subjectOf }),
      };
      state.presentations.set(key, presentation);
      const announced = state.announcedStarts.get(key);
      if (state.pendingStarts.has(key)) {
        flushStart(state, key, write, ascii);
      } else if (announced !== undefined && !state.announcedPresentations.has(key)) {
        // 没有规格时只补一行标题（与增补之前逐字相同）；有规格才带上按规格算出的摘要。
        write(
          presentation.subjectOf === undefined || announced.subjectInput === undefined
            ? `▶ ${event.identity.title}`
            : withDetail(`▶ ${event.identity.title}`, subjectDetail(presentation, announced)),
        );
        state.announcedPresentations.add(key);
      }
    }
    return true;
  }
  if (event.kind !== 'tool-started') {
    return false;
  }
  const eventRunId = event.runId ?? state.runId;
  const key = toolKey(eventRunId, event.callId);
  state.observedToolRunIds.add(eventRunId);
  if (state.settledTools.has(key)) {
    return true;
  }
  const announced = state.announcedStarts.get(key);
  if (announced !== undefined) {
    const repeated =
      announced.name === event.name &&
      announced.category === event.category &&
      announced.detail === event.detail;
    if (!repeated) {
      const line = plainLine(presentedTool(state, event), ascii);
      if (line !== undefined) {
        write(line);
        state.announcedStarts.set(key, event);
        if (state.presentations.has(key)) {
          state.announcedPresentations.add(key);
        }
      }
    }
    return true;
  }
  const repeated = state.pendingStarts.has(key);
  state.pendingStarts.set(key, event);
  if (repeated) {
    flushStart(state, key, write, ascii);
  } else {
    scheduleStartFlush(state, key, event, write, ascii);
  }
  return true;
}

function clearRunToolState(
  state: PlainState,
  event: Extract<ViewEvent, { kind: 'run-finished' }>,
): void {
  const runIds = finishingRunIds(state, event);
  for (const runId of runIds) {
    clearRunEntries(state.presentations.keys(), runId, (key) => state.presentations.delete(key));
    clearRunEntries(state.pendingStarts.keys(), runId, (key) => state.pendingStarts.delete(key));
    clearRunEntries(state.announcedStarts.keys(), runId, (key) =>
      state.announcedStarts.delete(key),
    );
    clearRunEntries(state.announcedPresentations, runId, (key) =>
      state.announcedPresentations.delete(key),
    );
    clearRunEntries(state.settledTools, runId, (key) => state.settledTools.delete(key));
    state.observedToolRunIds.delete(runId);
  }
}

function finishingRunIds(
  state: PlainState,
  event: Extract<ViewEvent, { kind: 'run-finished' }>,
): readonly (string | undefined)[] {
  return isReplayRunFinished(event) ? [...state.observedToolRunIds] : [event.runId ?? state.runId];
}

function finishTool(
  state: PlainState,
  event: Extract<ViewEvent, { kind: 'tool-finished' }>,
  write: (line: string) => void,
  ascii: boolean,
): void {
  const eventRunId = event.runId ?? state.runId;
  const key = toolKey(eventRunId, event.callId);
  state.observedToolRunIds.add(eventRunId);
  if (state.settledTools.has(key)) {
    return;
  }
  const hasPresentation = state.presentations.has(key);
  const presented = presentedTool(state, event);
  const includeName =
    !state.announcedStarts.has(key) || (hasPresentation && !state.announcedPresentations.has(key));
  state.presentations.delete(key);
  state.announcedStarts.delete(key);
  state.announcedPresentations.delete(key);
  state.settledTools.add(key);
  write(toolFinishedLine(presented, ascii, includeName));
}

function createPlainState(): PlainState {
  return {
    buffers: new Map<string, string>(),
    presentations: new Map<string, PlainPresentation>(),
    pendingStarts: new Map<string, ToolStarted>(),
    announcedStarts: new Map<string, ToolStarted>(),
    announcedPresentations: new Set<string>(),
    settledTools: new Set<string>(),
    observedToolRunIds: new Set<string | undefined>(),
    runId: undefined,
  };
}

/**
 * 攒着文本、到结束信号才成段打印。
 *
 * 攒的只有**未收尾的那一段**（每通道至多一段，协议保证），因此它的内存占用
 * 与会话长度无关——与 TUI 的活跃区是同一条纪律，只是这里没有重绘成本，
 * 有的是"一段话被拆成几百行"的可读性成本。
 *
 * 思考通道不打印：非交互模式的消费者要的是答案，而思考的体量常是答案的几倍。
 */
export function createPlainPrinter(write: (line: string) => void, ascii: boolean): PlainPrinter {
  const state = createPlainState();

  return {
    handle(event: ViewEvent): void {
      if (event.kind === 'run-started') {
        state.runId = event.runId;
      }
      if (captureToolStart(state, event, write, ascii)) {
        return;
      }
      if (event.kind === 'text') {
        state.buffers.set(event.channel, `${state.buffers.get(event.channel) ?? ''}${event.text}`);
        return;
      }
      if (event.kind === 'text-end') {
        flushTextBuffer(state.buffers, event.channel, write);
        return;
      }
      // 异常路径没有结束信号，由终态兜底冲刷——与 `render/model.ts` 同一条兜底。
      if (event.kind === 'run-finished') {
        for (const runId of finishingRunIds(state, event)) {
          flushRunStarts(state, runId, write, ascii);
        }
        for (const channel of [...state.buffers.keys()]) {
          flushTextBuffer(state.buffers, channel, write);
        }
        clearRunToolState(state, event);
      }
      if (event.kind === 'tool-progress' || event.kind === 'tool-finished') {
        flushStart(state, toolKey(event.runId ?? state.runId, event.callId), write, ascii);
      }
      if (event.kind === 'tool-finished') {
        finishTool(state, event, write, ascii);
        return;
      }
      const line = plainLine(event, ascii);
      if (line !== undefined) {
        write(line);
      }
    },
  };
}

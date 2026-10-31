/**
 * 工作项展示描述符的**生产侧状态**：哪一项归哪张清单卡、焦点在哪、上一次发出去的是什么。
 *
 * ## 为什么按会话记、而存储按运行记
 *
 * 清单卡的归属是「这一项**第一次**在这条会话里被建出来（或改动）的那一轮」：上一轮建的项
 * 在下一轮推进，更新落在上一轮那张卡上，不在新的一轮里另起一张（与现状转录「位置取首次
 * 出现」一致）。这份归属跨运行存在，于是按**会话标识**记一份，挂在工作区对象上（`WeakMap`，
 * 工作区没了跟着回收；前提见 `SessionLike`）。不按会话对象记：宿主每一轮都新开一个会话上下文（`openSessionContext`
 * 返回新对象），按对象记的话每一轮都是一份空状态——上一轮的卡既不会被新一轮接着更新，
 * 也不会在新一轮起跑时重发（`topos-work-card-settled-state` 裁决 6 的集成用例正是撞上这一点）。
 * 进程重启后归属丢失：之后再动的旧项会落进新一轮的卡里——转录卡本来就不进会话日志，
 * 重放时一张都看不见，丢的只是这一点连续性。
 *
 * **释放**：插件公共 API 没有会话关闭 / 删除的钩子，因此每个工作区下的会话状态是一张有界的最近使用表
 * （`SESSION_STATE_LIMIT`）：超出时淘汰最久未用、且此刻没有活着的运行的会话。被淘汰等同进程重启。
 *
 * ## 三条纪律
 *
 *  1. **基线不建卡**：跨轮次、跨会话的状态不是这一轮的事（与 `publish.ts` 的基线同一条），
 *     基线只用来对齐——不在新集合里的项从卡上消失；
 *  2. **派给能力块执行者的项一旦开工即由执行者自己呈现**：它们只在待办 / 受阻时留在卡上
 *     （执行者的卡要等开工才到）。这替代了界面从前「看见执行者的卡才撤掉任务行」的判据——
 *     owner 看不见别人的卡，但看得见自己的状态；
 *  3. **焦点以该插件最新一张转录卡为准**（design §23.9 第二轮裁决 3）：每次发卡，持有焦点的
 *     那张总是最后一个发；
 *  4. **本会话项转不转要看本会话有没有活着的运行**（`topos-work-card-settled-state`）：活着与否**只由**
 *     运行起跑（`begin`）与收场（`settle`）成对决定——发布、换焦点不记活，因此收场后的迟到写入不会复活，
 *     没装派生运行扩展的写入方也不会留下一个永远等不到收场的「活着的运行」。core 保证 `prepare` 成功必有
 *     `settle`（起跑失败也收场）。活着与否翻转时，本会话全部清单卡与活动行重算一遍（活动行与卡上条目同一
 *     判据，裁决 5），只发变了的那几张 / 那几行。
 */
import type { AgentEvent } from '@topos/core/protocol';
import { PRESENTATION_FIELD, type ExtensionDisplay } from '@topos/core/extension';

import { workFrame } from './frames.js';
import {
  TASK_LIST_TITLE,
  workActivityDisplayOf,
  workActivityGoneOf,
  workCardDisplayOf,
  workCardKeyOf,
} from './presentation.js';
import { publishingWorkStore } from './publish.js';
import type { WorkStore } from './types.js';
import { WORK_ACTIVITY_EVENT, WORK_CARD_EVENT } from './wire/events.js';
import { workFocusEvent, type WorkItemView } from './wire/view.js';

/** 派给这几种执行者的项一律留在卡上（它们没有自己的卡）。 */
const SELF_PRESENTED: ReadonlySet<string> = new Set(['self', 'job', 'user']);

/** 外部 Agent 的会话容器项：它们由外部 Agent 自己的界面呈现，不进清单也不进面板。 */
function isContainer(item: WorkItemView): boolean {
  return item.id.startsWith('external-agents-') && item.assignee === 'self';
}

/** 这一项此刻该不该由清单卡代表。 */
function representable(item: WorkItemView): boolean {
  if (isContainer(item)) {
    return false;
  }
  return (
    SELF_PRESENTED.has(item.assignee) || item.status === 'pending' || item.status === 'blocked'
  );
}

export interface WorkPresenter {
  /** 一次发布：`baseline` 为真即对齐帧（不建卡）。 */
  publish(runId: string, items: readonly WorkItemView[], baseline: boolean): void;
  /** 焦点挪动（与注入正文里标的「当前焦点」同源）。 */
  focus(id: string | undefined): void;
  /** 这次运行起跑：本会话有了活着的运行，停在进行中的本会话项随之重新转（裁决 6）。 */
  begin(runId: string): void;
  /** 这次运行收场：它不再算本会话活着的运行，停在进行中的本会话项随之停转。 */
  settle(runId: string): void;
}

interface SessionState {
  tree: readonly WorkItemView[];
  /** 工作项标识 → 它所在那张卡的运行标识。 */
  readonly cardOf: Map<string, string>;
  /** 运行标识 → 卡上的工作项标识（进卡先后）。 */
  readonly cards: Map<string, string[]>;
  focusId: string | undefined;
  readonly sentCards: Map<string, string>;
  readonly sentActivity: Map<string, string>;
  /** 本会话此刻活着的运行（`begin` 加入、`settle` 移出）。 */
  readonly liveRuns: Set<string>;
}

/**
 * 认一条会话要的两样：它所在的工作区对象与会话标识。
 *
 * **前提（契约）**：宿主在同一工作区的各轮运行间交出**同一个**工作区上下文对象（两个组合根今天都按工作区缓存）。
 * 前提不成立时不出错，只退化成「每轮一份空状态」：上一轮的卡不再被新一轮接着更新，也不在新一轮起跑时重发。
 */
export interface SessionLike {
  readonly workspace: object;
  readonly sessionId: string;
}

/** 每个工作区下至多保留这么多条会话的展示状态（最近使用优先；有活着的运行的不淘汰）。 */
export const SESSION_STATE_LIMIT = 64;

/** 工作区对象 → 会话标识 → 状态。`Map` 的插入序即最近使用序（命中时挪到末尾）。 */
const sessions = new WeakMap<object, Map<string, SessionState>>();

/** 超出上限时从最久未用的一端淘汰没有活着的运行的会话。 */
function evictIdle(byId: Map<string, SessionState>): void {
  for (const [sessionId, state] of byId) {
    if (byId.size <= SESSION_STATE_LIMIT) {
      return;
    }
    if (state.liveRuns.size === 0) {
      byId.delete(sessionId);
    }
  }
}

function stateOf(session: SessionLike): SessionState {
  let byId = sessions.get(session.workspace);
  if (byId === undefined) {
    byId = new Map();
    sessions.set(session.workspace, byId);
  }
  const hit = byId.get(session.sessionId);
  if (hit !== undefined) {
    byId.delete(session.sessionId);
    byId.set(session.sessionId, hit);
    return hit;
  }
  const fresh: SessionState = {
    tree: [],
    cardOf: new Map(),
    cards: new Map(),
    focusId: undefined,
    sentCards: new Map(),
    sentActivity: new Map(),
    liveRuns: new Set(),
  };
  byId.set(session.sessionId, fresh);
  evictIdle(byId);
  return fresh;
}

function displayFrame(type: string, display: ExtensionDisplay): AgentEvent {
  return workFrame({ type, [PRESENTATION_FIELD]: display } as { readonly type: string });
}

function dropFromCard(state: SessionState, id: string, touched: Set<string>): void {
  const runId = state.cardOf.get(id);
  if (runId === undefined) {
    return;
  }
  state.cardOf.delete(id);
  const ids = state.cards.get(runId) ?? [];
  state.cards.set(
    runId,
    ids.filter((one) => one !== id),
  );
  touched.add(runId);
}

/** 把一次发布折进归属表，返回动过的卡。 */
function reconcile(
  state: SessionState,
  runId: string,
  items: readonly WorkItemView[],
  baseline: boolean,
): Set<string> {
  const touched = new Set<string>();
  const previous = new Map(state.tree.map((item) => [item.id, item]));
  const present = new Set(items.map((item) => item.id));
  for (const id of [...state.cardOf.keys()]) {
    if (!present.has(id)) {
      dropFromCard(state, id, touched);
    }
  }
  for (const item of items) {
    const owner = state.cardOf.get(item.id);
    if (!representable(item)) {
      dropFromCard(state, item.id, touched);
      continue;
    }
    if (owner !== undefined) {
      if (JSON.stringify(previous.get(item.id)) !== JSON.stringify(item)) {
        touched.add(owner);
      }
      continue;
    }
    const changed = JSON.stringify(previous.get(item.id)) !== JSON.stringify(item);
    if (!baseline && changed) {
      state.cardOf.set(item.id, runId);
      state.cards.set(runId, [...(state.cards.get(runId) ?? []), item.id]);
      touched.add(runId);
    }
  }
  state.tree = items;
  return touched;
}

/**
 * 卡上一项都不剩了（都交给了执行者、或都离开了树）：**同键改发一张只喂活动面板的空描述符**，
 * 平台据此把那张卡从转录撤下（`placement: 'activity'` 不画卡，没有活动摘要也不进面板）。
 * 不发的话，屏幕上会留着一张写着「待办」、却再也不会更新的卡。
 */
function retractedCard(state: SessionState, runId: string): readonly AgentEvent[] {
  const display: ExtensionDisplay = {
    title: TASK_LIST_TITLE,
    key: workCardKeyOf(runId),
    placement: 'activity',
  };
  const wire = JSON.stringify(display);
  if (!state.sentCards.has(runId) || state.sentCards.get(runId) === wire) {
    return [];
  }
  state.sentCards.set(runId, wire);
  return [displayFrame(WORK_CARD_EVENT, display)];
}

function cardFrames(state: SessionState, touched: ReadonlySet<string>): readonly AgentEvent[] {
  const byId = new Map(state.tree.map((item) => [item.id, item]));
  const focusCard = state.focusId === undefined ? undefined : state.cardOf.get(state.focusId);
  // 持有焦点的那张排在最后：平台只认该插件最新一张卡上的焦点。
  const order = [...touched].filter((runId) => runId !== focusCard);
  if (focusCard !== undefined && (touched.size > 0 || touched.has(focusCard))) {
    order.push(focusCard);
  }
  return order.flatMap((runId) => {
    const items = (state.cards.get(runId) ?? []).flatMap((id) => {
      const item = byId.get(id);
      return item === undefined ? [] : [item];
    });
    if (items.length === 0) {
      return retractedCard(state, runId);
    }
    const display = workCardDisplayOf({
      runId,
      items,
      tree: state.tree,
      focusId: state.focusId,
      live: isLive(state),
    });
    const wire = JSON.stringify(display);
    if (state.sentCards.get(runId) === wire && runId !== focusCard) {
      return [];
    }
    state.sentCards.set(runId, wire);
    return [displayFrame(WORK_CARD_EVENT, display)];
  });
}

function activityFrames(
  state: SessionState,
  before: readonly WorkItemView[],
): readonly AgentEvent[] {
  const live = isLive(state);
  const present = new Set(state.tree.map((item) => item.id));
  const gone = before
    .filter((item) => !present.has(item.id) && state.sentActivity.has(item.id))
    .map((item) => {
      state.sentActivity.delete(item.id);
      return displayFrame(WORK_ACTIVITY_EVENT, workActivityGoneOf(item.id, item.title));
    });
  const rows = state.tree.flatMap((item) => {
    const display = isContainer(item)
      ? workActivityGoneOf(item.id, item.title)
      : workActivityDisplayOf(item, state.tree, live);
    const wire = JSON.stringify(display);
    if (
      state.sentActivity.get(item.id) === wire ||
      (isContainer(item) && !state.sentActivity.has(item.id))
    ) {
      return [];
    }
    state.sentActivity.set(item.id, wire);
    return [displayFrame(WORK_ACTIVITY_EVENT, display)];
  });
  return [...gone, ...rows];
}

function isLive(state: SessionState): boolean {
  return state.liveRuns.size > 0;
}

/** 把一次运行记进 / 移出活着的运行。返回活着与否是否翻转（翻转了就得重算全部卡）。 */
function markRun(state: SessionState, runId: string, live: boolean): boolean {
  const before = isLive(state);
  if (live) {
    state.liveRuns.add(runId);
  } else {
    state.liveRuns.delete(runId);
  }
  return before !== isLive(state);
}

/** 活着与否翻转之后：活动行与全部清单卡都重算（各自只发变了的）。 */
function relivedFrames(state: SessionState): readonly AgentEvent[] {
  return [...activityFrames(state, state.tree), ...cardFrames(state, new Set(state.cards.keys()))];
}

/** 一条会话的展示生产者。事件出口按运行给（每次运行一个出口）。 */
export function workPresenterFor(
  session: SessionLike,
  emit: (event: AgentEvent) => void,
): WorkPresenter {
  const state = stateOf(session);
  const send = (events: readonly AgentEvent[]): void => {
    for (const event of events) {
      emit(event);
    }
  };
  return {
    publish(runId, items, baseline) {
      const before = state.tree;
      const touched = reconcile(state, runId, items, baseline);
      send(activityFrames(state, before));
      send(cardFrames(state, touched));
    },
    focus(id) {
      if (state.focusId === id) {
        return;
      }
      const previous = state.focusId === undefined ? undefined : state.cardOf.get(state.focusId);
      state.focusId = id;
      const touched = new Set<string>(previous === undefined ? [] : [previous]);
      const next = id === undefined ? undefined : state.cardOf.get(id);
      if (next !== undefined) {
        touched.add(next);
      }
      send(cardFrames(state, touched));
    },
    begin(runId) {
      if (markRun(state, runId, true)) {
        send(relivedFrames(state));
      }
    },
    settle(runId) {
      if (markRun(state, runId, false)) {
        send(relivedFrames(state));
      }
    },
  };
}

interface RunLike {
  readonly runId: string;
  readonly session: SessionLike;
}

/** 包一层会发帧、会出展示描述符的存储。没有事件出口时原样返回（那时没人看得见）。 */
export function presentedWorkStore(
  run: RunLike,
  store: WorkStore,
  events: ((event: AgentEvent) => void) | undefined,
): WorkStore {
  if (events === undefined) {
    return store;
  }
  const presenter = workPresenterFor(run.session, events);
  return publishingWorkStore({
    store,
    emit: events,
    onPublished: (items, baseline) => presenter.publish(run.runId, items, baseline),
  });
}

/**
 * 运行起跑：本会话有了活着的运行，重发清单卡与活动行，让停在进行中的本会话项重新转
 * （`AgentInstallation.prepare` 调它，位于进入主循环之前；用户 2026-10-30 裁决 6）。
 */
export function beginWorkPresentation(
  run: RunLike,
  events: ((event: AgentEvent) => void) | undefined,
): void {
  if (events !== undefined) {
    workPresenterFor(run.session, events).begin(run.runId);
  }
}

/**
 * 运行收场：重发本会话的清单卡与活动行，让停在进行中的本会话项停转（`AgentInstallation.settle` 调它，
 * 位于终态之前，帧经同一条事件出口到达界面）。没有事件出口时什么都不做。
 */
export function settleWorkPresentation(
  run: RunLike,
  events: ((event: AgentEvent) => void) | undefined,
): Promise<void> {
  if (events !== undefined) {
    workPresenterFor(run.session, events).settle(run.runId);
  }
  return Promise.resolve();
}

/** 焦点挪动：先发线上焦点帧（团队面板等仍在读它），再让清单卡跟着换焦点。 */
export function emitWorkFocus(
  run: RunLike,
  events: ((event: AgentEvent) => void) | undefined,
  id: string | undefined,
): void {
  if (events === undefined) {
    return;
  }
  events(workFrame(workFocusEvent(id)));
  workPresenterFor(run.session, events).focus(id);
}

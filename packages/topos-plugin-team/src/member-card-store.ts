/**
 * **成员四帧 → 成员卡快照**（硬切 C6-6，design §23.22；折叠规则自 App `transcript-member.ts` 迁入）。
 *
 * 成员帧（开始 / 状态 / 进度 / 报告）照旧发出；每发一帧，这里把它并进这一位在这一项上的那张卡，
 * 再发一张**完整的**卡（实时卡实例）。平台只做「同键后到者替换」与成组，因此乱序合并、终态保护与
 * 「结论不被空串盖掉」这些判断全在这里，一处说了算。
 *
 * ## 归一键是「成员 + 工作项」
 *
 * 协议刻意不发第三个标识：成员是团里一个具名条目，它跑起来的唯一理由是某一项工作被指派给了它。
 * 同一位成员在两项工作上各跑一次是**两张卡**，不是互相覆盖。
 *
 * ## 只活在进程内存里
 *
 * 卡本就不进会话日志（重开会话不出现，与迁移前同），这里的表因此只是「这一刻每张卡长什么样」的
 * 工作底稿：按会话分开、有上限，进程重启即清空。
 */
import type { AgentEvent, AgentEventSink, ExtensionDisplay } from '@topos/core';
import { unknownAgentEvent, type UnknownAgentEvent } from '@topos/core/protocol';

import { BRAND_NAME } from './brand.js';
import {
  MEMBER_CARD_EVENT,
  MEMBER_CARDS_GROUP,
  MEMBER_CARDS_SURFACE,
  type MemberCardPayload,
} from './protocol/member-cards.js';
import {
  MEMBER_PROGRESS_FRAME,
  MEMBER_STARTED_FRAME,
  MEMBER_STATUS_FRAME,
  memberFramePayloadOf,
  type MemberExecutionRuntime,
} from './protocol/member-frames.js';
import { localAgentLabelOf } from './runtime-label.js';
import { memberActivityFramePayloadOf, type MemberActivityFrame } from './member-activity.js';
import { foldTrail, type StreamLedger } from './member-trail.js';

/** 一条会话至多记这么多张卡、进程至多记这么多条会话：底稿不是档案。 */
const CARDS_PER_SESSION = 200;
const SESSIONS = 64;
/** 交给界面的正文上限：实例载荷整份不得超过 64 KiB。 */
const TEXT_LIMIT = 24_000;

/** 活动面板里这一类的说法与父段等它时的措辞（与迁移前活动面板 / 段胶囊逐字同）。 */
export const MEMBER_KIND_LABEL = '团队成员';
export const MEMBER_WAITING_LABEL = '等待成员';

function stringOf(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function clip(text: string): string {
  return text.length <= TEXT_LIMIT ? text : `${text.slice(0, TEXT_LIMIT - 1)}…`;
}

function executionOf(value: unknown): MemberExecutionRuntime | undefined {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  const raw = value as Record<string, unknown>;
  if (raw.kind === 'topos' || raw.kind === 'a2a') {
    return { kind: raw.kind };
  }
  return raw.kind === 'local-cli' && typeof raw.provider === 'string'
    ? { kind: 'local-cli', provider: raw.provider }
    : undefined;
}

type CardFields = Omit<MemberCardPayload, 'id' | 'member' | 'workItemId' | 'team'>;

/**
 * **开始帧描述的是更早的那一刻，不许把已经收场的那位打回运行中**：续传时消费者真的会先看到报告、
 * 后看到开始。状态只在还没有状态时补 `running`；任务同理，收场之后正文已经是结论。标题另存一份，
 * 且不受这道闸管——续传先报告后起手那个次序里，这一帧是标题唯一的来源。
 */
function startedFields(base: CardFields, event: Readonly<Record<string, unknown>>): CardFields {
  const settled = base.status !== '' && base.status !== 'running';
  const task = stringOf(event.task);
  const expert = stringOf(event.expert);
  const execution = executionOf(event.execution) ?? base.execution;
  const workTitle = task ?? base.workTitle;
  /* 目录取第一次说得出的那个：同一位在同一项上跑的目录按定义相同，换来换去只会让抬头跳动。 */
  const project = base.project ?? stringOf(event.project);
  return {
    ...base,
    ...(project === undefined ? {} : { project }),
    task: settled ? base.task : (task ?? base.task),
    ...(workTitle === undefined ? {} : { workTitle }),
    expert: expert ?? base.expert,
    ...(execution === undefined ? {} : { execution }),
    status: base.status === '' ? 'running' : base.status,
  };
}

/**
 * 一句进度只在还没收场时写、只写正文，也不碰状态：一条迟到的进度不许盖掉结论，也不许把一位已经
 * 失败的成员打回运行中。
 */
function progressFields(base: CardFields, note: string | undefined): CardFields {
  const settled = base.status !== '' && base.status !== 'running';
  return settled || note === undefined || note === '' ? base : { ...base, task: note };
}

function mergedFields(base: CardFields, event: Readonly<Record<string, unknown>>): CardFields {
  if (event.type === MEMBER_STARTED_FRAME) {
    return startedFields(base, event);
  }
  if (event.type === MEMBER_PROGRESS_FRAME) {
    return progressFields(base, stringOf(event.note));
  }
  if (event.type === MEMBER_STATUS_FRAME) {
    /* 收场原因只在这一帧上；**空串与缺席是两件事**，这一帧没写不等于原因没了。 */
    const reason = stringOf(event.reason) ?? base.reason;
    return {
      ...base,
      status: stringOf(event.status) ?? base.status,
      ...(reason === undefined ? {} : { reason }),
    };
  }
  /* 报告把任务换成结论——**但空结论不是结论**，跑砸与被叫停时它就是空串。 */
  const summary = stringOf(event.summary);
  const locator = stringOf(event.locator) ?? base.locator;
  return {
    ...base,
    task: summary === undefined || summary === '' ? base.task : summary,
    status: stringOf(event.status) ?? base.status,
    ...(locator === undefined ? {} : { locator }),
  };
}

/** 状态 → 给人看的一档（与平台通用措辞表同一组词）。 */
export function memberStatusWord(status: string): string {
  const words: Readonly<Record<string, string>> = {
    running: '运行中',
    completed: '已完成',
    done: '已完成',
    failed: '失败',
    interrupted: '已中断',
    cancelled: '已取消',
  };
  return Object.hasOwn(words, status) ? (words[status] ?? status) : status;
}

/** 状态 → 平台的六值闭集（卡头色调与活动面板徽章）。 */
function markOf(status: string): 'running' | 'done' | 'failed' | 'stopped' {
  if (status === 'completed' || status === 'done') {
    return 'done';
  }
  if (status === 'failed') {
    return 'failed';
  }
  return status === 'interrupted' || status === 'cancelled' ? 'stopped' : 'running';
}

function runtimeTagOf(execution: MemberExecutionRuntime | undefined): string | undefined {
  if (execution === undefined) {
    return undefined;
  }
  if (execution.kind === 'topos') {
    return `${BRAND_NAME}内置`;
  }
  return execution.kind === 'a2a' ? '远程服务' : `本机 · ${localAgentLabelOf(execution.provider)}`;
}

function headlineOf(text: string): string {
  return (
    text
      .split('\n')
      .find((line) => line.trim() !== '')
      ?.trim() ?? ''
  );
}

/**
 * 简要卡（插件停用 / 界面打不开时平台照它画）与活动摘要：说得出「谁、在干什么、回来没有、为什么
 * 没成」，正文块按成员卡同一顺序（原因在前、结论在后）。
 */
function cardBlocksOf(card: MemberCardPayload): NonNullable<ExtensionDisplay['blocks']> {
  const reason = card.reason === undefined || card.reason === '' ? [] : [card.reason];
  const settled = card.status !== 'running';
  const body =
    settled && card.task.trim() !== '' && card.task.trim() !== (card.workTitle ?? '').trim()
      ? [card.task]
      : [];
  return [
    ...reason.map((text) => ({ kind: 'text' as const, text, format: 'callout' as const })),
    ...body.map((text) => ({ kind: 'text' as const, text, format: 'markdown' as const })),
  ];
}

export function memberCardDisplayOf(card: MemberCardPayload): ExtensionDisplay {
  const mark = markOf(card.status);
  const word = memberStatusWord(card.status);
  const tag = runtimeTagOf(card.execution);
  const summary = headlineOf(card.workTitle ?? '');
  const blocks = cardBlocksOf(card);
  return {
    title: card.member.trim() === '' ? '成员' : card.member,
    icon: 'bot',
    tone: 'violet',
    /* 色调按成员名、图标按专家：与成员卡同一条身份规则（同专家的两位不撞色）。 */
    avatar:
      card.expert === '' ? { seed: card.member } : { seed: card.member, iconSeed: card.expert },
    ...(tag === undefined ? {} : { tag }),
    ...(summary === '' ? {} : { summary }),
    state: word,
    status: mark,
    key: card.id,
    correlation: { key: card.workItemId },
    activity: {
      kindLabel: MEMBER_KIND_LABEL,
      status: mark,
      statusLabel: word,
      waitingLabel: MEMBER_WAITING_LABEL,
    },
    ...(blocks.length === 0 ? {} : { blocks, initiallyExpanded: true }),
    instance: { surface: MEMBER_CARDS_SURFACE, group: MEMBER_CARDS_GROUP, payload: card },
  };
}

export function memberCardFrameOf(card: MemberCardPayload): UnknownAgentEvent {
  return unknownAgentEvent(MEMBER_CARD_EVENT, {
    type: MEMBER_CARD_EVENT,
    display: memberCardDisplayOf(card),
  });
}

/** 一条会话里这一刻的全部卡。 */
interface MemberCardAttempt {
  isCurrent(): boolean;
  finish(): void;
}

export interface MemberCardBook {
  /** 同一张卡开始新尝试，返回该尝试是否仍拥有这张卡。 */
  beginAttempt(attempt: Pick<MemberCardPayload, 'member' | 'workItemId'>): MemberCardAttempt;
  /** 把一帧成员帧并进对应那张卡；不是成员帧即 `undefined`。 */
  apply(event: AgentEvent, team?: string, reset?: boolean): MemberCardPayload | undefined;
  /**
   * 把一条过程条目并进那张卡的执行导轨（执行导轨 B1）。返回更新后的卡；这一次不值得整张重发
   * （流式段落还没攒够）时返回 `undefined`。
   */
  activity(frame: MemberActivityFrame, team?: string): MemberCardPayload | undefined;
  /** 这条会话里有卡的工作项（黑板留言区据此判哪些留言已在某张卡上说过）。 */
  workItems(): ReadonlySet<string>;
}

function createBook(): MemberCardBook {
  const cards = new Map<string, MemberCardPayload>();
  const streams = new Map<string, StreamLedger>();
  const attempts = new Map<string, { current: boolean }>();
  const remember = (card: MemberCardPayload): void => {
    // 位置取首帧：更新原位替换，不挪到末尾（与平台「同键后到者替换、位置取首帧」同向）。
    cards.set(card.id, card);
    while (cards.size > CARDS_PER_SESSION) {
      const oldest = cards.keys().next().value as string;
      cards.delete(oldest);
      streams.delete(oldest);
    }
  };
  return {
    beginAttempt({ member, workItemId }) {
      const id = `${member}::${workItemId}`;
      const previous = attempts.get(id);
      if (previous !== undefined) {
        previous.current = false;
      }
      // 在飞尝试独立于快照缓存，终态封存后释放。
      const active = { current: true };
      attempts.set(id, active);
      return {
        isCurrent: () => active.current,
        finish() {
          if (active.current) {
            active.current = false;
            attempts.delete(id);
          }
        },
      };
    },
    activity(frame, team) {
      const id = `${frame.member}::${frame.workItemId}`;
      const existing = cards.get(id);
      let ledger = streams.get(id);
      if (ledger === undefined) {
        ledger = new Map();
        streams.set(id, ledger);
      }
      const folded = foldTrail(existing?.trail, frame.entry, ledger);
      const kept = team ?? existing?.team;
      const omitted = (existing?.trailOmitted ?? 0) + folded.dropped;
      const card: MemberCardPayload = {
        ...(existing ?? { expert: '', task: '', status: 'running' }),
        id,
        member: frame.member,
        workItemId: frame.workItemId,
        ...(kept === undefined ? {} : { team: kept }),
        ...(folded.trail.length === 0 ? {} : { trail: folded.trail }),
        ...(omitted === 0 ? {} : { trailOmitted: omitted }),
      };
      remember(card);
      return folded.changed ? card : undefined;
    },
    apply(event, team, reset = false) {
      const frame = memberFramePayloadOf(event as never);
      if (frame === undefined) {
        return undefined;
      }
      const member = stringOf(frame.member) ?? '';
      const workItemId = stringOf(frame.workItemId) ?? '';
      const id = `${member}::${workItemId}`;
      if (reset) {
        streams.delete(id);
      }
      const existing = reset ? undefined : cards.get(id);
      const base: CardFields = existing ?? { expert: '', task: '', status: '' };
      const merged = mergedFields(base, frame);
      const kept = team ?? existing?.team;
      const card: MemberCardPayload = {
        ...merged,
        status: merged.status === '' ? 'running' : merged.status,
        task: clip(merged.task),
        ...(merged.workTitle === undefined ? {} : { workTitle: clip(merged.workTitle) }),
        id,
        member,
        workItemId,
        ...(kept === undefined ? {} : { team: kept }),
        ...(existing?.trail === undefined ? {} : { trail: existing.trail }),
        ...(existing?.trailOmitted === undefined ? {} : { trailOmitted: existing.trailOmitted }),
      };
      remember(card);
      return card;
    },
    workItems() {
      return new Set([...cards.values()].map((card) => card.workItemId));
    },
  };
}

const books = new Map<string, MemberCardBook>();

/** 这条会话的卡底稿（按会话分开；超过上限时最久未用的那条会话先清掉）。 */
export function memberCardBookOf(sessionId: string): MemberCardBook {
  const found = books.get(sessionId);
  if (found !== undefined) {
    books.delete(sessionId);
    books.set(sessionId, found);
    return found;
  }
  const created = createBook();
  books.set(sessionId, created);
  while (books.size > SESSIONS) {
    books.delete(books.keys().next().value as string);
  }
  return created;
}

/**
 * 成员帧出口外面套一层：帧照发，随后发这一位的整张卡。团队名进卡（界面据它读黑板）。
 *
 * `seal`：一位成员在一项工作上**收尾**（报告或终态）时交出那张卡的封存历史事件（`member-history.ts`）。
 * 同一拍里先后到的终态与报告只封一次（取最后那份），每次尝试只封一次——卡在实时阶段只是实时卡
 * 实例（不进日志），回放靠这一条。
 */
export function withMemberCards(
  emit: AgentEventSink,
  sessionId: string,
  team?: string,
  seal?: (card: MemberCardPayload) => void,
  attempt?: Pick<MemberCardPayload, 'member' | 'workItemId'>,
): AgentEventSink {
  const book = memberCardBookOf(sessionId);
  const active = attempt === undefined ? undefined : book.beginAttempt(attempt);
  let reset = active !== undefined;
  const sealed = new Set<string>();
  const pending = new Map<string, MemberCardPayload>();
  const flush = (): void => {
    if (active?.isCurrent() === false) {
      pending.clear();
      return;
    }
    for (const [id, card] of pending) {
      pending.delete(id);
      if (!sealed.has(id)) {
        sealed.add(id);
        seal?.(card);
      }
    }
    active?.finish();
  };
  return (event) => {
    if (active?.isCurrent() === false) {
      return;
    }
    /*
     * 过程条目只并进卡、不往下传：成员的执行过程只在它自己的卡里出现，不作为原始帧进团长的帧流
     * （执行导轨 B1）。
     */
    const activity = memberActivityFramePayloadOf(event);
    if (activity !== undefined) {
      const updated = book.activity(activity, team);
      if (updated !== undefined) {
        emit(memberCardFrameOf(updated));
      }
      return;
    }
    emit(event);
    const card = book.apply(event, team, reset);
    if (card === undefined) {
      return;
    }
    reset = false;
    emit(memberCardFrameOf(card));
    if (
      (seal !== undefined || active !== undefined) &&
      card.status !== 'running' &&
      !sealed.has(card.id)
    ) {
      if (pending.size === 0) {
        queueMicrotask(flush);
      }
      pending.set(card.id, card);
    }
  };
}

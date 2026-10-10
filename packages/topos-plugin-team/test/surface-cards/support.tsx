/**
 * 成员卡界面用例的夹具（硬切 C6-6，自 App 的转录用例迁入）：用例里可读的成员帧字面量
 * （`type: 'member.started'` 一类）按产线线上形状包成本插件命名空间下的逃生舱帧，经本插件自己的
 * 卡底稿折成快照，再交给界面那一块名册画。判据仍落在结构与状态属性上。
 */
import { render } from '@testing-library/react';

import type { AgentEvent } from '@topos/core';

import { memberCardBookOf } from '@/member-card-store.js';
import type { MemberCardPayload } from '@/protocol/member-cards.js';
import {
  MEMBER_PROGRESS_FRAME,
  MEMBER_REPORT_FRAME,
  MEMBER_STARTED_FRAME,
  MEMBER_STATUS_FRAME,
} from '@/protocol/member-frames.js';
import { TeamBoard } from '@/surface-cards/MemberBoard.js';
import { emptyCardBoard, type BoardEntry, type CardBoard } from '@/surface-cards/model.js';

const WIRE_TYPES: Readonly<Record<string, string>> = {
  'member.started': MEMBER_STARTED_FRAME,
  'member.status': MEMBER_STATUS_FRAME,
  'member.report': MEMBER_REPORT_FRAME,
  'member.progress': MEMBER_PROGRESS_FRAME,
};

/** 成员帧字面量 → 线上逃生舱帧；别的帧原样返回。 */
export function memberWire<T extends object>(event: T): AgentEvent {
  const type = (event as { readonly type?: unknown }).type;
  const wire = typeof type === 'string' ? WIRE_TYPES[type] : undefined;
  if (wire === undefined) {
    return event as unknown as AgentEvent;
  }
  return { type: '$unknown', unknownType: wire, payload: { ...event, type: wire } } as never;
}

/** 一条会话里这一刻的成员卡（按首帧先后）。 */
export interface CardFeed {
  readonly members: readonly MemberCardPayload[];
}

let sessions = 0;

export function feed(...events: readonly Record<string, unknown>[]): CardFeed {
  sessions += 1;
  const book = memberCardBookOf(`fixture-session-${String(sessions)}`);
  const cards = new Map<string, MemberCardPayload>();
  for (const event of events) {
    const card = book.apply(memberWire(event));
    if (card !== undefined) {
      cards.set(card.id, card);
    }
  }
  return { members: [...cards.values()] };
}

export function boardOf(entries: readonly BoardEntry[], owned: readonly string[] = []): CardBoard {
  return { ...emptyCardBoard(), entries, owned: new Set(owned) };
}

export function renderBoard(cards: CardFeed, board: CardBoard = emptyCardBoard()) {
  return render(<TeamBoard members={cards.members} board={board} />);
}

/**
 * **迁入用例的转录垫片**：从 App 迁过来的用例原本把帧折进转录、再整段渲染转录；这里换成把帧折进
 * 本插件自己的卡底稿、再渲染那一块名册——用例主体与判据一字不动，只换这三样入口。
 */
export interface CardTranscript {
  readonly book: ReturnType<typeof memberCardBookOf>;
  readonly cards: ReadonlyMap<string, MemberCardPayload>;
  /** 迁入用例按「转录行」读折叠结果：一张卡一行，字段名照迁移前的成员行。 */
  readonly rows: readonly GuiRow[];
}

/** 迁移前成员行的那几格（迁入用例只读这些）。 */
export interface GuiRow {
  readonly kind: 'member';
  readonly id: string;
  readonly name: string;
  readonly expert: string;
  readonly status: string;
  readonly preview: string;
  readonly frozen: boolean;
  readonly workTitle?: string | undefined;
  readonly execution?: MemberCardPayload['execution'];
  readonly reason?: string | undefined;
  readonly locator?: string | undefined;
}

function rowOf(card: MemberCardPayload): GuiRow {
  return {
    kind: 'member',
    id: card.id,
    name: card.member,
    expert: card.expert,
    status: card.status,
    preview: card.task,
    frozen: card.status !== 'running',
    ...(card.workTitle === undefined ? {} : { workTitle: card.workTitle }),
    ...(card.execution === undefined ? {} : { execution: card.execution }),
    ...(card.reason === undefined ? {} : { reason: card.reason }),
    ...(card.locator === undefined ? {} : { locator: card.locator }),
  };
}

function transcriptOf(
  book: CardTranscript['book'],
  cards: ReadonlyMap<string, MemberCardPayload>,
): CardTranscript {
  return { book, cards, rows: [...cards.values()].map(rowOf) };
}

export function emptyTranscript(): CardTranscript {
  sessions += 1;
  return transcriptOf(memberCardBookOf(`fixture-session-${String(sessions)}`), new Map());
}

export function applyFrame(state: CardTranscript, frame: unknown): CardTranscript {
  const event = (frame as { readonly event?: unknown } | null | undefined)?.event;
  const card = state.book.apply((event ?? {}) as AgentEvent);
  if (card === undefined) {
    return state;
  }
  const cards = new Map(state.cards);
  cards.set(card.id, card);
  return transcriptOf(state.book, cards);
}

interface LegacyBoard {
  readonly entries: readonly BoardEntry[];
  readonly cursor?: Readonly<Record<string, number>> | undefined;
}

/** 名册 + 黑板（垫片）：有卡的工作项取这一份里的全部卡，与迁移前「整条转录里有主的」同一口径。 */
export function TranscriptPane(props: {
  readonly transcript: CardTranscript;
  readonly session?: unknown;
  readonly board?: LegacyBoard | undefined;
}) {
  const members = [...props.transcript.cards.values()];
  const board: CardBoard = {
    entries: props.board?.entries ?? [],
    cursor: { ...(props.board?.cursor ?? {}) },
    owned: new Set(members.map((one) => one.workItemId)),
  };
  return <TeamBoard members={members} board={board} />;
}

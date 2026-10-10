/**
 * **执行导轨的折叠**（执行导轨 B1）：外部运行时交回的过程条目 → 成员卡上的那一列行。
 *
 * 段落按 `id` 合并成一段（追加或整段替换），工具步骤按 `id` 原位更新状态，状态句逐条追加。
 * 卡是整份快照、实例载荷整份不得超过 64 KiB，因此导轨有三道上限：行数、每段长度（留尾部——
 * 「它此刻在说什么」在最后）、总字数（超了从最早那行丢起）。
 *
 * 流式段落每到一小片都会改卡，而每改一次都要整张重发：只在段落说完、工具或状态有变、或段落
 * 攒够一截时才说「该重发了」。
 */
import type { MemberRuntimeActivityEntry } from './member-runtimes.js';
import { toolFrameBookOf, toolFramesOf, withToolFrame } from './member-tool-frames.js';
import type { MemberTrailEntry } from './protocol/member-cards.js';

const TRAIL_ROWS = 60;
const TEXT_ROW_LIMIT = 1_500;
/** 按字计；中文 UTF-8 三字节，留给任务与结论的余量见 `member-card-store.ts` 的 `TEXT_LIMIT`。 */
const TRAIL_TEXT_BUDGET = 16_000;
/** 流式段落攒够这么多字才重发一次整卡。 */
const STREAM_STEP = 120;

export interface TrailFold {
  readonly trail: readonly MemberTrailEntry[];
  /** 这一次是否值得重发整卡。 */
  readonly changed: boolean;
  /** 这一次因上限从最早那头丢掉了几行（卡上累计成「较早的 N 步未保留」）。 */
  readonly dropped: number;
}

function tail(text: string): string {
  return text.length <= TEXT_ROW_LIMIT ? text : `…${text.slice(text.length - TEXT_ROW_LIMIT + 1)}`;
}

function sizeOf(entry: MemberTrailEntry): number {
  if (entry.kind === 'tool') {
    // 工具帧已压成有界的一小串（`member-tool-frames.ts`）：按序列化后的长度计。
    return JSON.stringify(entry.frames).length;
  }
  return entry.text.length;
}

function bounded(rows: MemberTrailEntry[], changed: boolean): TrailFold {
  let next = rows.length > TRAIL_ROWS ? rows.slice(rows.length - TRAIL_ROWS) : rows;
  let total = next.reduce((sum, one) => sum + sizeOf(one), 0);
  while (total > TRAIL_TEXT_BUDGET && next.length > 1) {
    total -= sizeOf(next[0]!);
    next = next.slice(1);
  }
  return { trail: next, changed, dropped: rows.length - next.length };
}

/** 每张卡记一笔「上次重发之后这一段又多了几个字」。 */
export type StreamLedger = Map<string, number>;

function foldText(
  rows: MemberTrailEntry[],
  entry: Extract<MemberRuntimeActivityEntry, { kind: 'text' }>,
  ledger: StreamLedger,
): boolean {
  const index = rows.findIndex((one) => one.kind === 'text' && one.id === entry.id);
  const previous = index < 0 ? undefined : rows[index];
  const before = previous?.kind === 'text' ? previous.text : '';
  const body = tail(entry.replace ? entry.text : `${before}${entry.text}`);
  const row: MemberTrailEntry = {
    kind: 'text',
    id: entry.id,
    text: body,
    ...(entry.thinking === true ? { thinking: true as const } : {}),
  };
  if (index < 0) {
    rows.push(row);
  } else {
    rows[index] = row;
  }
  const pending = (ledger.get(entry.id) ?? 0) + entry.text.length;
  const flush = index < 0 || entry.done || entry.replace || pending >= STREAM_STEP;
  ledger.set(entry.id, flush ? 0 : pending);
  return flush;
}

/** 把一条过程条目并进导轨。空段落（运行时用来「开段」的那一片）不占一行。 */
export function foldTrail(
  trail: readonly MemberTrailEntry[] | undefined,
  entry: MemberRuntimeActivityEntry,
  ledger: StreamLedger,
): TrailFold {
  const rows = [...(trail ?? [])];
  if (entry.kind === 'text') {
    if (entry.text === '' && !rows.some((one) => one.kind === 'text' && one.id === entry.id)) {
      return { trail: trail ?? [], changed: false, dropped: 0 };
    }
    const changed = foldText(rows, entry, ledger);
    return bounded(rows, changed);
  }
  if (entry.kind === 'tool') {
    const index = rows.findIndex((one) => one.kind === 'tool' && one.id === entry.id);
    const previous = index < 0 ? undefined : rows[index];
    const book = withToolFrame(
      toolFrameBookOf(previous?.kind === 'tool' ? previous.frames : []),
      entry.frame,
    );
    const next: MemberTrailEntry = {
      kind: 'tool',
      id: entry.id,
      frames: toolFramesOf(book, entry.id) as Extract<MemberTrailEntry, { kind: 'tool' }>['frames'],
    };
    if (index < 0) {
      rows.push(next);
    } else {
      rows[index] = next;
    }
    return bounded(rows, true);
  }
  rows.push({ kind: 'status', text: tail(entry.text), level: entry.level });
  return bounded(rows, true);
}

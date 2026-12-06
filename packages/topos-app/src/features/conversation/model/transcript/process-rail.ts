/**
 * 处理记录的**动作档导轨**（U02）：一轮里的过程行怎样排成一行一行的动作。
 *
 * 运行中与完成后走同一个函数、同一套判据——完成那一刻只换头部摘要，导轨的行数与每一行
 * 的归属都不变（用户裁决 Q1=A：两种时刻都展开到动作档，完成时零跳动）。
 *
 * 只按通用字段分组：标题取 `processTitle`，合并只看种类、标题、摘要是否存在与偏离档，
 * 不认任何具体工具或插件。
 */
import { processTitle } from '@/shared/lib/agent-identity.js';
import { isDoneStatus } from '@/shared/lib/process-names.js';

import { type GuiRow } from './transcript-types.js';

/** 一行末尾摆什么：成功是缺省，什么都不摆；只有偏离缺省时才摆。 */
export type RailMark = 'none' | 'running' | 'failed' | 'other';

export type RailEntry =
  | {
      readonly kind: 'action';
      readonly key: string;
      readonly title: string;
      readonly mark: RailMark;
      readonly rows: readonly GuiRow[];
    }
  /** 非动作行（提示、插件卡）：成段交回调用方，按它们原本的样子画。 */
  | { readonly kind: 'other'; readonly key: string; readonly rows: readonly GuiRow[] };

export type RailPhase = 'running' | 'done' | 'stopped';

export interface RailSummary {
  readonly phase: RailPhase;
  /** 工具调用步数（思考、提示不算步）。 */
  readonly steps: number;
  readonly failed: number;
}

const ACTION_KINDS: ReadonlySet<string> = new Set(['tool', 'think']);
const OTHER_TERMINALS: ReadonlySet<string> = new Set(['rejected', 'interrupted', 'cancelled']);

export function railMarkOf(row: GuiRow): RailMark {
  if (row.status === 'failed') {
    return 'failed';
  }
  if (!row.frozen && !isDoneStatus(row.status)) {
    return 'running';
  }
  return row.status !== undefined && OTHER_TERMINALS.has(row.status) ? 'other' : 'none';
}

/** 进行中与成功同档：一步跑完时留在原行；失败与其余终态各自成档。 */
function mergeClassOf(row: GuiRow): string {
  const mark = railMarkOf(row);
  if (mark === 'running' || mark === 'none') {
    return 'plain';
  }
  return mark === 'other' ? `other:${row.status ?? ''}` : mark;
}

function hasSummary(row: GuiRow): boolean {
  return row.summary !== undefined && row.summary !== '';
}

function joinable(head: GuiRow, row: GuiRow): boolean {
  return (
    head.kind === row.kind &&
    hasSummary(head) &&
    hasSummary(row) &&
    processTitle(head) === processTitle(row) &&
    mergeClassOf(head) === mergeClassOf(row)
  );
}

function lineMarkOf(rows: readonly GuiRow[]): RailMark {
  const marks = rows.map(railMarkOf);
  for (const mark of ['failed', 'other', 'running'] as const) {
    if (marks.includes(mark)) {
      return mark;
    }
  }
  return 'none';
}

function actionEntry(rows: readonly GuiRow[]): RailEntry {
  const head = rows[0] as GuiRow;
  return { kind: 'action', key: head.id, title: processTitle(head), mark: lineMarkOf(rows), rows };
}

/** 行的键取首个成员的标识：后来的成员并进来，键不变，已展开的那一行不会因此合上。 */
export function railEntriesOf(rows: readonly GuiRow[]): readonly RailEntry[] {
  const out: RailEntry[] = [];
  let run: GuiRow[] = [];
  let other: GuiRow[] = [];
  const flushRun = (): void => {
    if (run.length > 0) {
      out.push(actionEntry(run));
      run = [];
    }
  };
  const flushOther = (): void => {
    if (other.length > 0) {
      out.push({ kind: 'other', key: (other[0] as GuiRow).id, rows: other });
      other = [];
    }
  };
  for (const row of rows) {
    if (!ACTION_KINDS.has(row.kind)) {
      flushRun();
      other.push(row);
      continue;
    }
    flushOther();
    const head = run[0];
    if (head !== undefined && !joinable(head, row)) {
      flushRun();
    }
    run.push(row);
  }
  flushRun();
  flushOther();
  return out;
}

export function railPhaseOf(input: {
  readonly replying: boolean;
  readonly cancelled: boolean;
  readonly runStatus: string | undefined;
}): RailPhase {
  if (input.cancelled || input.runStatus === 'interrupted') {
    return 'stopped';
  }
  return input.replying ? 'running' : 'done';
}

export function railSummaryOf(rows: readonly GuiRow[], phase: RailPhase): RailSummary {
  const tools = rows.filter((row) => row.kind === 'tool');
  return {
    phase,
    steps: tools.length,
    failed: tools.filter((row) => railMarkOf(row) === 'failed').length,
  };
}

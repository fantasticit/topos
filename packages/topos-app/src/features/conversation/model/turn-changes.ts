/**
 * 本轮改动卡（U07）的数据：宿主按轮记下的改前改后，与界面要的计数。
 *
 * 形状与宿主控制面 `session.changes.*` 一一对应；计数复用文件预览那一份逐行差异，
 * 卡片摘要里的「+增 −删」与展开后 DiffView 画出来的是同一份结果。
 */
import { textDiff } from '@topos/ui/shared/file-preview/model/index.js';

export type TurnChangeState = 'applied' | 'reverted';

export interface TurnChangeSummary {
  readonly runId: string;
  readonly fileCount: number;
  readonly complete: boolean;
  readonly concurrent: boolean;
  readonly state: TurnChangeState;
}

export interface TurnChangeFile {
  readonly path: string;
  readonly kind: 'modified' | 'created' | 'deleted';
  readonly before: string | null;
  readonly after: string | null;
  readonly textual: boolean;
  /** 本轮之后又被改过，撤销 / 重新应用时跳过。 */
  readonly skipped: boolean;
}

export interface TurnChangeView {
  readonly runId: string;
  readonly state: TurnChangeState;
  readonly complete: boolean;
  readonly concurrent: boolean;
  readonly files: readonly TurnChangeFile[];
}

export interface LineStats {
  readonly added: number;
  readonly removed: number;
}

/** 一个文件的「+增 −删」：改的那几行两边各算一次（与常见差异工具的计法一致）。算不出即 `undefined`。 */
export function lineStatsOf(file: TurnChangeFile): LineStats | undefined {
  if (!file.textual) {
    return undefined;
  }
  const diff = textDiff(file.before ?? '', file.after ?? '');
  if (diff.status === 'identical') {
    return { added: 0, removed: 0 };
  }
  if (diff.status !== 'ready') {
    return undefined;
  }
  return { added: diff.added + diff.changed, removed: diff.removed + diff.changed };
}

export function totalStatsOf(stats: readonly (LineStats | undefined)[]): LineStats {
  return stats.reduce<LineStats>(
    (sum, one) => ({
      added: sum.added + (one?.added ?? 0),
      removed: sum.removed + (one?.removed ?? 0),
    }),
    { added: 0, removed: 0 },
  );
}

/** 撤销可用：改前内容完整、且没有并发改动混进来。 */
export function revertible(summary: Pick<TurnChangeSummary, 'complete' | 'concurrent'>): boolean {
  return summary.complete && !summary.concurrent;
}

/** 宿主写失败时带回来的那个文件（错误数据里的 `path`）。 */
export function failedPathOf(error: unknown): string | undefined {
  const data = (error as { data?: unknown } | null)?.data;
  if (typeof data === 'object' && data !== null && 'path' in data) {
    const value = (data as { path?: unknown }).path;
    return typeof value === 'string' ? value : undefined;
  }
  return undefined;
}

/** 宿主列表里的一项是否合法；不合法的丢掉，不让一条坏记录挡住整张转录。 */
export function summariesOf(raw: unknown): readonly TurnChangeSummary[] {
  const turns = (raw as { turns?: unknown } | null)?.turns;
  if (!Array.isArray(turns)) {
    return [];
  }
  return turns.filter(
    (turn): turn is TurnChangeSummary =>
      typeof turn === 'object' &&
      turn !== null &&
      typeof (turn as TurnChangeSummary).runId === 'string' &&
      typeof (turn as TurnChangeSummary).fileCount === 'number' &&
      ((turn as TurnChangeSummary).state === 'applied' ||
        (turn as TurnChangeSummary).state === 'reverted'),
  );
}

import type { UiSession } from '@/features/conversation/model/session.js';
import type { GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';

interface ComposerRun {
  readonly sessionId: string;
  readonly runId: string;
  readonly status?: unknown;
}

/** 只消费当前运行尚未收场的行，不从历史内容猜测运行阶段。 */
export function composerActivityOf(
  session: Pick<UiSession, 'sessionId' | 'phase'> | undefined,
  runs: readonly ComposerRun[],
  rows: readonly GuiRow[],
) {
  if (session?.phase === 'needs-input') {
    return 'waiting';
  }
  if (session?.phase === 'queued') {
    return 'queued';
  }
  if (session?.phase !== 'running') {
    return undefined;
  }
  const run = activityRunOf(runs, rows);
  if (run === undefined || run.status !== undefined || run.sessionId !== session.sessionId) {
    return 'working';
  }
  const current = rows.filter((row) => row.runId === run.runId && row.role !== 'user');
  return latestActivityOf(current);
}

/** 只有用户输入的记录尚未执行，不能覆盖仍在输出的运行。 */
function activityRunOf(runs: readonly ComposerRun[], rows: readonly GuiRow[]) {
  const inputOnly = new Set(rows.filter((row) => row.role === 'user').map((row) => row.runId));
  for (const row of rows) {
    if (row.role !== 'user') {
      inputOnly.delete(row.runId);
    }
  }
  let latest: ComposerRun | undefined;
  for (const run of runs) {
    if (!inputOnly.has(run.runId)) {
      latest = run;
    }
  }
  return latest;
}

function activityRow(row: GuiRow): boolean {
  return (
    row.kind === 'tool' || ((row.kind === 'think' || row.kind === 'text') && Boolean(row.text))
  );
}

/** 封存也是最近活动的边界，不让更早的开放段在工具结束后重新接管。 */
function latestActivityOf(rows: readonly GuiRow[]) {
  let latest: GuiRow | undefined;
  for (const row of rows) {
    if (activityRow(row) && (latest === undefined || row.seq > latest.seq)) {
      latest = row;
    }
  }
  if (latest === undefined || latest.frozen || latest.kind === 'tool') {
    return 'working';
  }
  return latest.kind === 'think' ? 'thinking' : 'writing';
}

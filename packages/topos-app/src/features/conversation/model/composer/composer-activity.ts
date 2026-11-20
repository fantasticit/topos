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
  run: ComposerRun | undefined,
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
  if (run === undefined || run.status !== undefined || run.sessionId !== session.sessionId) {
    return 'working';
  }
  const current = rows.filter((row) => row.runId === run.runId && row.role !== 'user');
  return latestActivityOf(current);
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

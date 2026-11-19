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
  const active = rows.filter(
    (row) =>
      row.runId === run.runId && !row.frozen && row.speaker === undefined && row.role !== 'user',
  );
  return activeActivityOf(active);
}

function activeActivityOf(rows: readonly GuiRow[]) {
  if (rows.some((row) => row.kind === 'tool')) {
    return 'working';
  }
  let latest: GuiRow | undefined;
  for (const row of rows) {
    if (
      (row.kind === 'think' || row.kind === 'text') &&
      row.text &&
      (latest === undefined || row.seq > latest.seq)
    ) {
      latest = row;
    }
  }
  if (latest === undefined) {
    return 'working';
  }
  return latest.kind === 'think' ? 'thinking' : 'writing';
}

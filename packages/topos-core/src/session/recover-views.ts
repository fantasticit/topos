import { deriveMessages } from './derive.js';
import { matchesAudience } from './source-projection.js';
import type { SessionLog } from './log.js';
import type { ViewEdit } from './view-types.js';
import { ViewCommitError } from './view-commit.js';

/** 恢复能力缺席或原件丢失时，用不可变日志恢复原投影，不让失效引用成为唯一事实。 */
export async function recoverUnavailableViews(options: {
  readonly log: SessionLog;
  readonly audience?: Readonly<Record<string, string>> | undefined;
  readonly available: (locator: string) => Promise<boolean>;
  readonly signal?: AbortSignal | undefined;
}): Promise<number> {
  const records = await options.log.records();
  const history = deriveMessages(
    options.log.sessionId,
    records,
    options.audience === undefined ? {} : { audience: options.audience },
  );
  const edits: ViewEdit[] = [];
  for (const { seq, value } of records) {
    if (value.type !== 'session.view-commit' || value.sourceSessionId !== options.log.sessionId) {
      continue;
    }
    if (
      !matchesAudience(value, options.audience === undefined ? {} : { audience: options.audience })
    ) {
      continue;
    }
    for (const edit of value.edits) {
      if (edit.kind !== 'user' && edit.kind !== 'segment') {
        continue;
      }
      const active = edit.sources.some(
        (ref) => history.sourceVisibility?.get(ref.seq)?.viewSeq === seq,
      );
      if (!active || (await options.available(edit.archive.locator))) {
        continue;
      }
      edits.push({ kind: 'restore', sources: edit.sources });
    }
  }
  if (edits.length === 0 || options.signal?.aborted) {
    return 0;
  }
  try {
    await options.log.append(
      [
        {
          type: 'session.view-commit',
          version: 1,
          sourceSessionId: options.log.sessionId,
          baseThroughSeq: history.throughSeq,
          ...(options.audience === undefined ? {} : { audience: options.audience }),
          edits,
        },
      ],
      { signal: options.signal },
    );
    return edits.length;
  } catch (error) {
    if (error instanceof ViewCommitError && error.code === 'STALE_BASE') {
      return 0;
    }
    throw error;
  }
}

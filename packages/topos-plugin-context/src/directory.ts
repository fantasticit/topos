import { deriveMessages } from '@topos/core';
import {
  commitViewEdits,
  viewAudienceForSources,
  segmentReceiptOf,
  sourceSnapshotsOf,
  sourceRefOf,
  type HistoryFoldOptions,
  type SourceRef,
} from '@topos/core/extension';

/** 较旧片段合并为一条目录；事实仍按原始来源归档，不拿旧摘要作为新事实。 */
export async function boundSegmentDirectory(options: HistoryFoldOptions): Promise<number> {
  const records = await options.log.records();
  const history = deriveMessages(
    options.log.sessionId,
    records,
    options.audience === undefined ? {} : { audience: options.audience },
  );
  const directories = history.messages.filter(
    (message) => message.origin.sourceType === 'session.view-commit',
  );
  if (directories.length <= 7) {
    return 0;
  }
  const bySeq = new Map(records.map((record) => [record.seq, record]));
  const refs = new Map<number, SourceRef>();
  for (const message of directories.slice(0, -6)) {
    const coverage = history.coverage?.get(message.origin.seq) ?? [];
    if (coverage.some((seq) => options.protectedSources?.has(seq))) {
      continue;
    }
    for (const seq of coverage) {
      const raw = bySeq.get(seq);
      if (raw) {
        refs.set(seq, sourceRefOf(raw));
      }
    }
  }
  const sources = [...refs.values()].sort((a, b) => a.seq - b.seq);
  if (sources.length === 0) {
    return 0;
  }
  const snapshots = sourceSnapshotsOf(records, sources, options.audience);
  const archive = await options.blobs.put(new TextEncoder().encode(JSON.stringify(snapshots)));
  return (
    await commitViewEdits(
      options,
      records,
      [{ kind: 'segment', sources, archive, text: segmentReceiptOf(sources, archive) }],
      viewAudienceForSources(records, sources, options.audience),
    )
  ).committed;
}

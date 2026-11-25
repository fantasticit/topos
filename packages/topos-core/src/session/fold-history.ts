import { inspectProjectionMaterialization } from './projection-materialization.js';
import { projectionFor } from './source-projection.js';
/** 机械收据保留用户身份，片段折叠只引用原始来源，不归纳活动状态。 */
import type { BlobStore, StoredRecord } from '../store/types.js';
import { userReceiptOf, segmentReceiptOf } from './source-receipts.js';
import { deriveMessages, type ModelHistory } from './derive.js';
import type { SessionLog } from './log.js';
import type { ModelContentBlock, ModelRole, SessionEvent } from './types.js';
import { currentInteractionStart, sourceRefOf, ViewCommitError } from './view-commit.js';
import { protectedSourceSeqs } from './protected-sources.js';
import { sourceSnapshotsOf, viewAudienceForSources } from './source-snapshots.js';
import type { SourceRef, ViewCommitEvent, ViewEdit } from './view-types.js';

export interface HistoryFoldOptions {
  readonly log: SessionLog;
  readonly blobs: BlobStore;
  readonly budget: number;
  readonly estimate: (
    messages: readonly { role: ModelRole; content: readonly ModelContentBlock[] }[],
  ) => number;
  readonly audience?: Readonly<Record<string, string>> | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly minUserCodeUnits?: number | undefined;
  readonly protectedSources?: ReadonlySet<number> | undefined;
}
export interface HistoryFoldResult {
  readonly committed: number;
  readonly stale: boolean;
  readonly before: number;
  readonly after: number;
}

function project(
  options: HistoryFoldOptions,
  records: readonly StoredRecord<SessionEvent>[],
): ModelHistory {
  return deriveMessages(
    options.log.sessionId,
    records,
    options.audience === undefined ? {} : { audience: options.audience },
  );
}

export async function commitViewEdits(
  options: HistoryFoldOptions,
  records: readonly StoredRecord<SessionEvent>[],
  edits: readonly ViewEdit[],
  audience?: Readonly<Record<string, string>>,
): Promise<HistoryFoldResult> {
  const before = options.estimate(project(options, records).messages);
  if (edits.length === 0 || options.signal?.aborted) {
    return { committed: 0, stale: false, before, after: before };
  }
  const event: ViewCommitEvent = {
    type: 'session.view-commit',
    version: 1,
    sourceSessionId: options.log.sessionId,
    baseThroughSeq: records.at(-1)?.seq ?? 0,
    ...(audience === undefined ? {} : { audience }),
    edits,
  };
  const candidate = project(options, [...records, { seq: event.baseThroughSeq + 1, value: event }]);
  const after = options.estimate(candidate.messages);
  const isRecovery = edits.every((edit) => edit.kind === 'restore' || edit.kind === 'map');
  if (!isRecovery && before - after < 128) {
    return { committed: 0, stale: false, before, after: before };
  }
  try {
    await options.log.append([event], { signal: options.signal });
  } catch (error) {
    if (error instanceof ViewCommitError && error.code === 'STALE_BASE') {
      return { committed: 0, stale: true, before, after: before };
    }
    throw error;
  }
  return { committed: edits.length, stale: false, before, after };
}

export async function foldHistoricalUsers(options: HistoryFoldOptions): Promise<HistoryFoldResult> {
  const records = await options.log.records();
  const history = project(options, records);
  const before = options.estimate(history.messages);
  const start = currentInteractionStart(records);
  const min = options.minUserCodeUnits ?? 16000;
  const edits: ViewEdit[] = [];
  let after = before;
  for (const record of records) {
    if (after <= options.budget || options.signal?.aborted) {
      break;
    }
    if (record.value.type !== 'user.message' || record.seq >= start) {
      continue;
    }
    if (record.value.text.length < min || options.protectedSources?.has(record.seq)) {
      continue;
    }
    const representation = history.sourceVisibility?.get(record.seq)?.representation;
    if (representation !== 'original' && representation !== 'equivalent') {
      continue;
    }
    const bytes = new TextEncoder().encode(record.value.text);
    if (new TextDecoder().decode(bytes) !== record.value.text) {
      continue;
    }
    let archive;
    try {
      archive = await options.blobs.put(bytes);
    } catch {
      continue;
    }
    const target = { ...record, value: record.value };
    const edit: ViewEdit = {
      kind: 'user',
      sources: [sourceRefOf(record)],
      archive,
      text: userReceiptOf(target, archive),
      length: record.value.text.length,
    };
    const candidate: ViewCommitEvent = {
      type: 'session.view-commit',
      version: 1,
      sourceSessionId: options.log.sessionId,
      baseThroughSeq: history.throughSeq,
      edits: [...edits, edit],
    };
    const cost = options.estimate(
      project(options, [...records, { seq: history.throughSeq + 1, value: candidate }]).messages,
    );
    if (after - cost < 128) {
      continue;
    }
    edits.push(edit);
    after = cost;
  }
  return commitViewEdits(options, records, edits);
}

export function segmentGroups(
  options: HistoryFoldOptions,
  records: readonly StoredRecord<SessionEvent>[],
  history: ModelHistory,
): SourceRef[][] {
  const start = currentInteractionStart(records);
  const protectedSources = new Set([
    ...protectedSourceSeqs(records, options.audience),
    ...(options.protectedSources ?? []),
  ]);
  const bySeq = new Map(records.map((record) => [record.seq, record]));
  const materialized = inspectProjectionMaterialization(records);
  const groups: SourceRef[][] = [];
  let group: SourceRef[] = [];
  const flush = () => {
    if (group.length > 0) {
      groups.push(group.sort((left, right) => left.seq - right.seq));
      group = [];
    }
  };
  for (const message of history.messages) {
    const seq = message.origin.seq;
    const record = bySeq.get(seq);
    if (!record || seq >= start || message.role === 'system') {
      flush();
      continue;
    }
    // 旧摘要是缺少原文的边界，不能进入新的原始片段或阻断其后的合法回收。
    if (projectionFor(record.value, materialized.modelByTarget.get(seq))?.kind === 'replace') {
      flush();
      continue;
    }
    if (record.value.type === 'user.message' || protectedSources.has(seq)) {
      flush();
      continue;
    }
    const coverage = history.coverage?.get(seq) ?? [seq];
    if (coverage.some((source) => protectedSources.has(source))) {
      flush();
      continue;
    }
    for (const source of coverage) {
      const original = bySeq.get(source);
      if (original) {
        group.push(sourceRefOf(original));
      }
    }
  }
  flush();
  return groups;
}

export async function foldHistoricalSegments(
  options: HistoryFoldOptions,
): Promise<HistoryFoldResult> {
  const records = await options.log.records();
  const history = project(options, records);
  const before = options.estimate(history.messages);
  const edits: ViewEdit[] = [];
  let after = before;
  for (const sources of segmentGroups(options, records, history)) {
    if (after <= options.budget || options.signal?.aborted) {
      break;
    }
    const snapshots = sourceSnapshotsOf(records, sources, options.audience);
    let archive;
    try {
      archive = await options.blobs.put(new TextEncoder().encode(JSON.stringify(snapshots)));
    } catch {
      continue;
    }
    const text = segmentReceiptOf(sources, archive);
    const edit: ViewEdit = { kind: 'segment', sources, text, archive };
    const candidate: ViewCommitEvent = {
      type: 'session.view-commit',
      version: 1,
      sourceSessionId: options.log.sessionId,
      baseThroughSeq: history.throughSeq,
      ...(options.audience === undefined ? {} : { audience: options.audience }),
      edits: [...edits, edit],
    };
    const cost = options.estimate(
      project(options, [...records, { seq: history.throughSeq + 1, value: candidate }]).messages,
    );
    if (after - cost < 128) {
      continue;
    }
    edits.push(edit);
    after = cost;
  }
  const refs = edits.flatMap((edit) => edit.sources);
  return commitViewEdits(
    options,
    records,
    edits,
    viewAudienceForSources(records, refs, options.audience),
  );
}

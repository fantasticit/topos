/** 原始模型来源的快照；不把编辑、旧摘要或未授权 payload 送进新摘要。 */
import type { StoredRecord } from '../store/types.js';
import { inspectProjectionMaterialization } from './projection-materialization.js';
import { projectionFor, matchesAudience } from './source-projection.js';
import { sourceRefOf, ViewCommitError } from './view-commit.js';
import type { ModelContentBlock, ModelRole, SessionEvent } from './types.js';
import type { SourceRef } from './view-types.js';

export interface SourceSnapshot {
  readonly source: SourceRef;
  readonly sourceType: string;
  readonly role: ModelRole;
  readonly content: readonly ModelContentBlock[];
  readonly at?: number;
  readonly toolResult?: Pick<
    Extract<SessionEvent, { type: 'tool.result' }>,
    'callId' | 'name' | 'isError' | 'code' | 'locator' | 'bytes'
  >;
}

export function sourceSnapshotsOf(
  records: readonly StoredRecord<SessionEvent>[],
  sources: readonly SourceRef[],
  audience?: Readonly<Record<string, string>>,
): readonly SourceSnapshot[] {
  const bySeq = new Map(records.map((record) => [record.seq, record]));
  const materialized = inspectProjectionMaterialization(records);
  return sources.map((source): SourceSnapshot => {
    const record = bySeq.get(source.seq);
    if (!record || sourceRefOf(record).digest !== source.digest) {
      throw new ViewCommitError('INVALID_VIEW', '原始来源不存在或其内容版本已变化。');
    }
    const projection = projectionFor(record.value, materialized.modelByTarget.get(source.seq));
    if (!projection || projection.kind === 'system' || projection.kind === 'replace') {
      throw new ViewCommitError('INVALID_VIEW', '摘要或系统指令不能作为新片段的原始事实。');
    }
    if (!matchesAudience(projection, audience === undefined ? {} : { audience })) {
      throw new ViewCommitError('INVALID_VIEW', '当前请求无权读取该历史来源。');
    }
    return {
      source,
      sourceType: record.value.type === 'extension' ? record.value.extType : record.value.type,
      role: projection.role,
      content: projection.content,
      ...(record.value.at === undefined ? {} : { at: record.value.at }),
      ...(record.value.type === 'tool.result' ? { toolResult: toolResultFacts(record.value) } : {}),
    };
  });
}

/** 授权过滤先于索引与对象访问；索引内容仅覆盖日志中的原始模型表示。 */
export function searchableSnapshotsOf(
  records: readonly StoredRecord<SessionEvent>[],
  audience?: Readonly<Record<string, string>>,
): readonly SourceSnapshot[] {
  const materialized = inspectProjectionMaterialization(records);
  const sources: SourceRef[] = [];
  for (const record of records) {
    const projection = projectionFor(record.value, materialized.modelByTarget.get(record.seq));
    if (!projection || projection.kind === 'system' || projection.kind === 'replace') {
      continue;
    }
    if (!matchesAudience(projection, audience === undefined ? {} : { audience })) {
      continue;
    }
    sources.push(sourceRefOf(record));
  }
  return sourceSnapshotsOf(records, sources, audience);
}

/** 全公共来源的表示跨运行持久；任一受限来源使整个编辑继承本次受众。 */
export function viewAudienceForSources(
  records: readonly StoredRecord<SessionEvent>[],
  sources: readonly SourceRef[],
  audience?: Readonly<Record<string, string>>,
): Readonly<Record<string, string>> | undefined {
  const selected = new Set(sources.map((source) => source.seq));
  const materialized = inspectProjectionMaterialization(records);
  const restricted = records.some((record) => {
    if (!selected.has(record.seq)) {
      return false;
    }
    const projection = projectionFor(record.value, materialized.modelByTarget.get(record.seq));
    return (
      projection !== undefined && 'audience' in projection && projection.audience !== undefined
    );
  });
  return restricted ? audience : undefined;
}

function toolResultFacts(
  value: Extract<SessionEvent, { type: 'tool.result' }>,
): NonNullable<SourceSnapshot['toolResult']> {
  const { callId, name, isError, code, locator, bytes } = value;
  return {
    callId,
    name,
    ...(isError === undefined ? {} : { isError }),
    ...(code === undefined ? {} : { code }),
    ...(locator === undefined ? {} : { locator }),
    ...(bytes === undefined ? {} : { bytes }),
  };
}

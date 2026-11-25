import type { StoredRecord } from '../store/types.js';
import type { SessionEvent } from './types.js';
import { projectionFor, matchesAudience } from './source-projection.js';
import { inspectProjectionMaterialization } from './projection-materialization.js';

/** 最新所有者快照属于当前状态；策略不能把它折入历史摘要。 */
export function protectedSourceSeqs(
  records: readonly StoredRecord<SessionEvent>[],
  audience?: Readonly<Record<string, string>>,
): ReadonlySet<number> {
  const latest = new Map<string, number>();
  const materialized = inspectProjectionMaterialization(records);
  for (const { seq, value } of records) {
    if (value.type !== 'extension') {
      continue;
    }
    const projection = projectionFor(value, materialized.modelByTarget.get(seq));
    if (!projection || !matchesAudience(projection, audience === undefined ? {} : { audience })) {
      continue;
    }
    if (projection.kind === 'slot') {
      latest.set(`slot:${projection.slot}`, seq);
    } else if (projection.kind === 'message' && projection.role === 'user') {
      latest.set(`message:${value.extType}`, seq);
    }
  }
  return new Set(latest.values());
}

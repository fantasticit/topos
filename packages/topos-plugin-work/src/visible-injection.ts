import type { SessionEvent, StoredRecord } from '@topos/core';
import { isFullyVisible, sourceHistoryOf, sourceRefOf, visibilityOf } from '@topos/core/extension';
import { workInjectedTextOf } from './events.js';

/** 只检查最新修订，不能拿较旧的完整快照替代较新的已折叠快照。 */
export function lastVisibleWorkInjection(
  records: readonly StoredRecord<SessionEvent>[],
  audience?: Readonly<Record<string, string>>,
  sessionId?: string,
): string | undefined {
  let latest: StoredRecord<SessionEvent> | undefined;
  for (const record of records) {
    if (workInjectedTextOf(record.value) !== undefined) {
      latest = record;
    }
  }
  if (latest === undefined) {
    return undefined;
  }
  const history = sourceHistoryOf(records, { sessionId, audience });
  return isFullyVisible(visibilityOf(sourceRefOf(latest), history))
    ? workInjectedTextOf(latest.value)
    : undefined;
}

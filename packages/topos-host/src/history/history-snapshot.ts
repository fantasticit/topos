import { replayEvents } from '@topos/core';
import { createServerJournal } from '@topos/core/protocol';
import type { ToposHost } from '../host.js';
import type { TaskRef } from '../task-metadata.js';
import { HostError } from '../errors.js';
import { compactPresentationPending, replayRunIdOf } from '../history-replay.js';
import { historyRecords } from './history-read.js';
import { assertHistoryIdle } from './history-preview.js';

/** 从同一份权威记录投影；不重订阅，也不混用内存帧与修订前的缓存。 */
export async function taskHistorySnapshot(host: ToposHost, ref: TaskRef, expectedRevision: number) {
  assertHistoryIdle(host, ref);
  const { records, historyRevision } = await historyRecords(host, ref);
  assertHistoryIdle(host, ref);
  if (historyRevision !== expectedRevision) {
    throw new HostError('HISTORY_CONFLICT', '任务历史已变化，请刷新后重试。');
  }
  const journal = createServerJournal({ runId: replayRunIdOf(ref.sessionId) });
  const frames = replayEvents(compactPresentationPending(records), { preserveRunScope: true }).map(
    (event) => journal.event(event),
  );
  return {
    historyRevision,
    envelope: { type: 'frames' as const, sessionId: ref.sessionId, frames, replay: true },
  };
}

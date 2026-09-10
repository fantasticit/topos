import type { BlobStore, EventStore } from '@topos/core';
import type { ExternalTask, TaskEvent, TaskJournal } from './task-types.js';

export function createTaskJournal(
  events: EventStore<TaskEvent>,
  blobs: BlobStore,
  mirror?: (task: ExternalTask, event: TaskEvent, original: TaskEvent) => Promise<void>,
): TaskJournal {
  const snapshots = new Map<string, { seq: number; task?: ExternalTask }>();
  return {
    async snapshot(taskId) {
      const cursor: { seq: number; task?: ExternalTask } = {
        ...(snapshots.get(taskId) ?? { seq: 0 }),
      };
      for await (const row of events.read(taskId, cursor.seq)) {
        cursor.seq = row.seq;
        if (row.value.kind !== 'state') {
          continue;
        }
        const event =
          row.value.storageFormat === 'json-event' && row.value.blob !== undefined
            ? (JSON.parse(
                new TextDecoder().decode(await blobs.get(row.value.blob.locator)),
              ) as TaskEvent)
            : row.value;
        const task = event.data as ExternalTask | undefined;
        if (task?.id === taskId && typeof task.revision === 'number') {
          cursor.task = task;
        }
      }
      snapshots.set(taskId, cursor);
      return cursor.task === undefined ? undefined : structuredClone(cursor.task);
    },
    async append(task, event) {
      let stored = event;
      const bytes = new TextEncoder().encode(JSON.stringify(event));
      if (bytes.length > 32 * 1024) {
        stored = {
          storageFormat: 'json-event',
          kind: event.kind,
          at: event.at,
          blob: await blobs.put(bytes),
          ...(event.instructionId === undefined ? {} : { instructionId: event.instructionId }),
        };
      }
      await events.append(task.id, [stored]);
      await mirror?.(task, stored, event);
    },
    async readAll(task) {
      const result: { seq: number; event: TaskEvent }[] = [];
      for await (const row of events.read(task.id)) {
        const event =
          row.value.storageFormat === 'json-event' && row.value.blob !== undefined
            ? (JSON.parse(
                new TextDecoder().decode(await blobs.get(row.value.blob.locator)),
              ) as TaskEvent)
            : row.value;
        result.push({ seq: row.seq, event });
      }
      return result;
    },
    async read(task, after = 0) {
      const result: { seq: number; event: TaskEvent }[] = [];
      for await (const row of events.read(task.id, after)) {
        const event =
          row.value.storageFormat === 'json-event' && row.value.blob !== undefined
            ? (JSON.parse(
                new TextDecoder().decode(await blobs.get(row.value.blob.locator)),
              ) as TaskEvent)
            : row.value;
        result.push({ seq: row.seq, event });
        if (result.length >= 500) {
          break;
        }
      }
      return result;
    },
    async result(text) {
      return blobs.put(new TextEncoder().encode(text));
    },
    async text(ref) {
      return new TextDecoder().decode(await blobs.get(ref.locator));
    },
  };
}

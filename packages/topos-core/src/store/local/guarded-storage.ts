import path from 'node:path';
import type { DocStore, EventStore, StoredRecord } from '../types.js';
import { assertStorageWritable, withStorageMaintenanceGate } from './maintenance-gate.js';
import { registerStorageParticipant } from './maintenance-participants.js';

export function guardedDocuments(home: string, store: DocStore): DocStore {
  const run = <T>(task: () => Promise<T>) =>
    withStorageMaintenanceGate(home, async () => {
      await registerStorageParticipant(home);
      return task();
    });
  const mutate = <T>(key: string, task: () => Promise<T>) =>
    run(async () => {
      await assertStorageWritable(home, path.resolve(home, key));
      return task();
    });
  return {
    read: (key) => run(() => store.read(key)),
    exists: (key) => run(() => store.exists(key)),
    list: (prefix) => run(() => store.list(prefix)),
    write: (key, value) => mutate(key, () => store.write(key, value)),
    delete: (key) => mutate(key, () => store.delete(key)),
    ...(store.stat === undefined ? {} : { stat: (key: string) => run(() => store.stat!(key)) }),
    ...(store.runExclusive === undefined
      ? {}
      : {
          runExclusive: <T>(key: string, task: () => Promise<T>) =>
            mutate(key, () => store.runExclusive!(key, task)),
        }),
  };
}

export function guardedEvents<T>(home: string, root: string, store: EventStore<T>): EventStore<T> {
  const run = <R>(task: () => Promise<R>) =>
    withStorageMaintenanceGate(home, async () => {
      await registerStorageParticipant(home);
      return task();
    });
  const mutate = <R>(stream: string, task: () => Promise<R>) =>
    run(async () => {
      await assertStorageWritable(home, path.resolve(root, stream));
      return task();
    });
  return {
    append: (stream, records) => mutate(stream, () => store.append(stream, records)),
    segments: (stream) => mutate(stream, () => store.segments(stream)),
    lastSeq: (stream) => mutate(stream, () => store.lastSeq(stream)),
    async *read(stream, fromSeq) {
      const records = await mutate(stream, async () => {
        const out: StoredRecord<T>[] = [];
        for await (const record of store.read(stream, fromSeq)) {
          out.push(record);
        }
        return out;
      });
      yield* records;
    },
    ...(store.readBounded === undefined
      ? {}
      : ({
          async *readBounded(stream, options) {
            const records = await mutate(stream, async () => {
              const selected: StoredRecord<T>[] = [];
              for await (const record of store.readBounded!(stream, options)) {
                selected.push(record);
              }
              return selected;
            });
            yield* records;
          },
        } satisfies Pick<EventStore<T>, 'readBounded'>)),
    ...(store.drop === undefined
      ? {}
      : { drop: (stream: string) => mutate(stream, () => store.drop!(stream)) }),
    ...(store.appendIfTail === undefined
      ? {}
      : {
          appendIfTail: (stream: string, tail: number, records: readonly T[]) =>
            mutate(stream, () => store.appendIfTail!(stream, tail, records)),
        }),
    ...(store.withStreamPublicationLease === undefined
      ? {}
      : {
          withStreamPublicationLease: <R>(stream: string, task: () => Promise<R>) =>
            mutate(stream, () => store.withStreamPublicationLease!(stream, task)),
        }),
  };
}

import type { MemorySnapshot, EditableMemoryRecord } from './memory-commands.js';

export function replaceRecord(
  snapshot: MemorySnapshot,
  id: string,
  updated: EditableMemoryRecord,
): MemorySnapshot {
  const replace = (records: readonly EditableMemoryRecord[]) =>
    records.map((record) => (record.id === id ? updated : record));
  return updated.scope === 'user'
    ? { ...snapshot, user: replace(snapshot.user) }
    : { ...snapshot, workspace: snapshot.workspace === null ? null : replace(snapshot.workspace) };
}

export function upsertRecord(
  snapshot: MemorySnapshot,
  record: EditableMemoryRecord,
): MemorySnapshot {
  const exists = (record.scope === 'user' ? snapshot.user : (snapshot.workspace ?? [])).some(
    (item) => item.id === record.id,
  );
  if (exists) {
    return replaceRecord(snapshot, record.id, record);
  }
  return record.scope === 'user'
    ? { ...snapshot, user: [...snapshot.user, record] }
    : {
        ...snapshot,
        workspace: snapshot.workspace === null ? null : [...snapshot.workspace, record],
      };
}

export function removeRecord(
  snapshot: MemorySnapshot,
  record: EditableMemoryRecord,
): MemorySnapshot {
  return record.scope === 'user'
    ? { ...snapshot, user: snapshot.user.filter((item) => item.id !== record.id) }
    : {
        ...snapshot,
        workspace: snapshot.workspace?.filter((item) => item.id !== record.id) ?? null,
      };
}

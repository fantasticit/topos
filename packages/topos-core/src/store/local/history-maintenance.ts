import { mkdir, readFile, realpath, rename, rm, statfs, unlink } from 'node:fs/promises';
import path from 'node:path';
import type {
  HistoryFileSnapshot,
  HistoryMaintenanceReceipt,
  LocalHistoryMaintenancePort,
} from '../maintenance-types.js';
import { observeMaintenance } from './maintenance-observation.js';
import { StoreError } from '../types.js';
import { writeFileAtomic } from './atomic-write.js';
import { assertNoOtherStorageParticipant } from './maintenance-participants.js';
import {
  checkedMaintenancePath,
  digestOf,
  historySnapshot,
  safeMaintenanceKey,
} from './maintenance-files.js';
import {
  ACTIVE_FILE,
  MAINTENANCE_DIRECTORY,
  REMOVED_FILE,
  removedDirectories,
  withStorageMaintenanceGate,
} from './maintenance-gate.js';

interface MaintenanceJournal {
  schemaVersion: 1;
  id: string;
  phase: 'preparing' | 'committed';
  selected: HistoryFileSnapshot[];
  receipt: HistoryMaintenanceReceipt;
}
type FaultStage = 'prepared' | 'moved' | 'committed';

async function readOptional(file: string): Promise<string | undefined> {
  return readFile(file, 'utf8').catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') {
      return undefined;
    }
    throw error;
  });
}

function journalOf(raw: string): MaintenanceJournal {
  const value = JSON.parse(raw) as MaintenanceJournal;
  if (
    value.schemaVersion !== 1 ||
    !['preparing', 'committed'].includes(value.phase) ||
    !Array.isArray(value.selected) ||
    !value.receipt
  ) {
    throw new StoreError('CORRUPT_DOC', '维护记录损坏，请保留恢复材料。');
  }
  safeMaintenanceKey(value.id);
  for (const snapshot of value.selected) {
    safeMaintenanceKey(snapshot.directory);
    if (snapshot.directory.startsWith(MAINTENANCE_DIRECTORY) || !Array.isArray(snapshot.files)) {
      throw new StoreError('CORRUPT_DOC', '维护范围无效，请保留恢复材料。');
    }
    for (const file of snapshot.files) {
      safeMaintenanceKey(file.name);
    }
  }
  return value;
}

async function restore(root: string, base: string, journal: MaintenanceJournal): Promise<void> {
  for (const [index, snapshot] of journal.selected.entries()) {
    for (const file of snapshot.files) {
      const staged = path.join(base, 'rollback', journal.id, String(index), file.name);
      const bytes = await readFile(staged).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') {
          return undefined;
        }
        throw error;
      });
      if (bytes === undefined) {
        const source = await checkedMaintenancePath(root, `${snapshot.directory}/${file.name}`);
        if (digestOf(await readFile(source)) !== file.digest) {
          throw new StoreError('CORRUPT_DOC', '原历史无法校验，已停止恢复。');
        }
        continue;
      }
      if (digestOf(bytes) !== file.digest) {
        throw new StoreError('CORRUPT_DOC', '回滚材料校验失败，已停止恢复。');
      }
      const parent = path.dirname(`${snapshot.directory}/${file.name}`);
      const parentPath = await checkedMaintenancePath(root, parent);
      const target = path.join(parentPath, path.basename(file.name));
      const existing = await readFile(target).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') {
          return undefined;
        }
        throw error;
      });
      if (existing !== undefined && digestOf(existing) !== file.digest) {
        throw new StoreError('WRITE_CONFLICT', '原历史与恢复材料冲突，请保留两份文件。');
      }
      if (existing === undefined) {
        await rename(staged, target);
      }
    }
  }
}

async function finish(root: string, base: string, journal: MaintenanceJournal): Promise<void> {
  const removed = new Set(await removedDirectories(root));
  for (const item of journal.receipt.items) {
    if (item.status === 'deleted') {
      removed.add(item.directory);
    }
  }
  await writeFileAtomic(path.join(base, REMOVED_FILE), JSON.stringify([...removed]));
  await rm(path.join(base, 'rollback', journal.id), { recursive: true, force: true });
  await writeFileAtomic(
    path.join(base, 'receipts', `${journal.id}.json`),
    JSON.stringify(journal.receipt),
  );
}

async function recover(root: string): Promise<void> {
  const base = path.join(root, MAINTENANCE_DIRECTORY);
  const raw = await readOptional(path.join(base, ACTIVE_FILE));
  if (raw === undefined) {
    return;
  }
  const journal = journalOf(raw);
  if (journal.phase === 'committed') {
    await finish(root, base, journal);
  } else {
    await restore(root, base, journal);
    await rm(path.join(base, 'rollback', journal.id), { recursive: true, force: true });
  }
  await unlink(path.join(base, ACTIVE_FILE));
}

async function unchanged(root: string, snapshot: HistoryFileSnapshot): Promise<boolean> {
  try {
    return (
      (
        await historySnapshot(
          root,
          snapshot.directory,
          snapshot.files.map((file) => file.name),
        )
      ).fingerprint === snapshot.fingerprint
    );
  } catch {
    return false;
  }
}

async function backup(
  root: string,
  target: string,
  id: string,
  selected: readonly HistoryFileSnapshot[],
): Promise<void> {
  const bytes = selected.flatMap((s) => s.files).reduce((sum, file) => sum + file.bytes, 0);
  await mkdir(target, { recursive: true, mode: 0o700 });
  const resolved = await realpath(target);
  for (const snapshot of selected) {
    const source = await checkedMaintenancePath(root, snapshot.directory);
    if (resolved === source || resolved.startsWith(`${source}${path.sep}`)) {
      throw new StoreError('INVALID_ARGUMENT', '备份位置不能位于待清理历史中。');
    }
  }
  const volume = await statfs(target);
  if (volume.bavail * volume.bsize < bytes + 1024 * 1024) {
    throw new StoreError('INVALID_ARGUMENT', '备份位置空间不足，请选择其他位置。');
  }
  const directory = path.join(target, id);
  await mkdir(directory, { mode: 0o700 });
  for (const [index, snapshot] of selected.entries()) {
    for (const file of snapshot.files) {
      const source = await checkedMaintenancePath(root, `${snapshot.directory}/${file.name}`);
      const content = await readFile(source);
      if (digestOf(content) !== file.digest) {
        throw new StoreError('WRITE_CONFLICT', '历史在备份时发生变化。');
      }
      const output = path.join(directory, String(index), file.name);
      await writeFileAtomic(output, content);
      if (digestOf(await readFile(output)) !== file.digest) {
        throw new StoreError('CORRUPT_DOC', '备份校验失败。');
      }
    }
  }
  await writeFileAtomic(
    path.join(directory, 'manifest.json'),
    JSON.stringify({ schemaVersion: 1, selected }),
  );
}

async function execute(
  root: string,
  id: string,
  snapshots: readonly HistoryFileSnapshot[],
  backupDirectory: string | undefined,
  fault: (stage: FaultStage) => void,
): Promise<HistoryMaintenanceReceipt> {
  safeMaintenanceKey(id);
  if (
    id.includes('/') ||
    snapshots.length === 0 ||
    new Set(snapshots.map((s) => s.directory)).size !== snapshots.length
  ) {
    throw new StoreError('INVALID_ARGUMENT', '清理计划范围无效。');
  }
  const base = path.join(root, MAINTENANCE_DIRECTORY);
  const previous = await readOptional(path.join(base, 'receipts', `${id}.json`));
  if (previous !== undefined) {
    return JSON.parse(previous) as HistoryMaintenanceReceipt;
  }
  await recover(root);
  await assertNoOtherStorageParticipant(root);
  const volume = await statfs(root);
  const required = Buffer.byteLength(JSON.stringify(snapshots)) * 2 + 1024 * 1024;
  if (volume.bavail * volume.bsize < required) {
    throw new StoreError('INVALID_ARGUMENT', '历史所在磁盘空间不足，请释放其他空间后重试。');
  }
  const selected: HistoryFileSnapshot[] = [];
  const items: HistoryMaintenanceReceipt['items'][number][] = [];
  for (const snapshot of snapshots) {
    const matches = await unchanged(root, snapshot);
    if (matches) {
      selected.push(snapshot);
    }
    items.push(
      matches
        ? { directory: snapshot.directory, status: 'deleted' }
        : { directory: snapshot.directory, status: 'skipped', reason: 'changed' },
    );
  }
  if (backupDirectory !== undefined) {
    await backup(root, backupDirectory, id, selected);
  }
  const receipt: HistoryMaintenanceReceipt = {
    id,
    status: selected.length === snapshots.length ? 'completed' : 'partial',
    items,
    reclaimedBytes: selected.flatMap((s) => s.files).reduce((n, f) => n + f.bytes, 0),
    ...(backupDirectory === undefined ? {} : { backupDirectory: path.join(backupDirectory, id) }),
  };
  const journal: MaintenanceJournal = {
    schemaVersion: 1,
    id,
    phase: 'preparing',
    selected,
    receipt,
  };
  await writeFileAtomic(path.join(base, ACTIVE_FILE), JSON.stringify(journal));
  fault('prepared');
  for (const [index, snapshot] of selected.entries()) {
    for (const file of snapshot.files) {
      const source = await checkedMaintenancePath(root, `${snapshot.directory}/${file.name}`);
      const target = path.join(base, 'rollback', id, String(index), file.name);
      await mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
      await rename(source, target);
      if (digestOf(await readFile(target)) !== file.digest) {
        throw new StoreError('WRITE_CONFLICT', '历史在准备清理时发生变化，已保留恢复材料。');
      }
      fault('moved');
    }
  }
  journal.phase = 'committed';
  await writeFileAtomic(path.join(base, ACTIVE_FILE), JSON.stringify(journal));
  fault('committed');
  await finish(root, base, journal);
  await unlink(path.join(base, ACTIVE_FILE));
  return receipt;
}

export function createLocalHistoryMaintenance(
  root: string,
  fault: (stage: FaultStage) => void = () => undefined,
): LocalHistoryMaintenancePort {
  return {
    runExclusive: (task) => withStorageMaintenanceGate(root, task),
    receipt: (id) =>
      withStorageMaintenanceGate(root, async () => {
        safeMaintenanceKey(id);
        if (id.includes('/')) {
          throw new StoreError('INVALID_ARGUMENT', '维护标识无效。');
        }
        const raw = await readOptional(
          path.join(root, MAINTENANCE_DIRECTORY, 'receipts', `${id}.json`),
        );
        return raw === undefined ? undefined : (JSON.parse(raw) as HistoryMaintenanceReceipt);
      }),
    snapshot: (directory, names) =>
      withStorageMaintenanceGate(root, () => historySnapshot(root, directory, names)),
    execute: (id, snapshots, backupDirectory) =>
      withStorageMaintenanceGate(root, () => execute(root, id, snapshots, backupDirectory, fault)),
    recover: () =>
      observeMaintenance('recover', () =>
        withStorageMaintenanceGate(root, () =>
          observeMaintenance('recover.journal', () => recover(root)),
        ),
      ),
  };
}

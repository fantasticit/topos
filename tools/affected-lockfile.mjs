import { isDeepStrictEqual } from 'node:util';
import { parse } from 'yaml';

import { baseForUpdate, git } from './affected-push-git.mjs';

const LOCKFILE = 'pnpm-lock.yaml';
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

function readLockfile(text) {
  try {
    const doc = parse(text);
    if (
      !isRecord(doc) ||
      String(doc.lockfileVersion) !== '9.0' ||
      ![doc.importers, doc.packages, doc.snapshots].every(isRecord)
    ) {
      return null;
    }
    return doc;
  } catch {
    return null;
  }
}

function globalSettings(doc) {
  return Object.fromEntries(
    Object.entries(doc).filter(([key]) => !['importers', 'packages', 'snapshots'].includes(key)),
  );
}

/** 只接受新增记录；已有记录被改写或移除时保留全仓回归。 */
function preservesEntries(before, after) {
  return Object.entries(before).every(
    ([key, value]) => Object.hasOwn(after, key) && isDeepStrictEqual(value, after[key]),
  );
}

/**
 * 已有依赖记录完全不变时，新增依赖只可能由改过的 importer 引入。
 * 返回对应清单路径，交给现有反向依赖规则；null 表示无法缩小范围。
 */
export function lockfileWorkspaceFiles(beforeText, afterText, workspaces) {
  const before = readLockfile(beforeText);
  const after = readLockfile(afterText);
  if (!before || !after) {
    return null;
  }
  const unchangedGlobals = isDeepStrictEqual(globalSettings(before), globalSettings(after));
  const unchangedExisting =
    preservesEntries(before.packages, after.packages) &&
    preservesEntries(before.snapshots, after.snapshots);
  if (!unchangedGlobals || !unchangedExisting) {
    return null;
  }
  const directories = new Set(workspaces.map(({ directory }) => directory));
  const importers = new Set([...Object.keys(before.importers), ...Object.keys(after.importers)]);
  const files = [];
  for (const directory of importers) {
    if (isDeepStrictEqual(before.importers[directory], after.importers[directory])) {
      continue;
    }
    if (!directories.has(directory) || !Object.hasOwn(after.importers, directory)) {
      return null;
    }
    files.push(`${directory}/package.json`);
  }
  // 只有解析后完全相同的锁文件才允许无检查；孤立记录变化仍完整回归。
  return files.length > 0 || isDeepStrictEqual(before, after) ? files.sort() : null;
}

export function scopeFilesForPush(files, updates, repoRoot, remoteName, workspaces) {
  if (!files.includes(LOCKFILE)) {
    return files;
  }
  const scoped = new Set(files.filter((file) => file !== LOCKFILE));
  for (const update of updates) {
    const base = baseForUpdate(repoRoot, remoteName, update);
    if (!base) {
      return files;
    }
    const before = git(repoRoot, ['show', `${base}:${LOCKFILE}`], true);
    const after = git(repoRoot, ['show', `${update.localSha}:${LOCKFILE}`], true);
    const changed = lockfileWorkspaceFiles(before, after, workspaces);
    if (changed === null) {
      return files;
    }
    for (const file of changed) {
      scoped.add(file);
    }
  }
  return [...scoped].sort();
}

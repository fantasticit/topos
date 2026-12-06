/**
 * **附加工作目录**（E8 / U16）：本机程序在工作区之外还可读写的目录，按会话记。
 *
 * - 有会话时记在这条会话名下；还没有会话（新任务的输入框）时记在工作区的草稿里，这条新任务第一次
 *   绑定引擎时收进会话、草稿清空。
 * - 每轮派发前按这份清单取「此刻可用的」：目录不存在或无法访问的跳过（界面据同一判据标 T103），
 *   工作区本身或其子目录不重复给（工作区已经覆盖）。
 * - 取到的清单进任务的 `access.extraDirs`：Claude 透传 `additionalDirectories`（`--add-dir`），
 *   Codex 在可写档透传 `sandbox_workspace_write.writable_roots`；当前权限档位同样适用。
 */
import type { DocStore } from '@topos/core';
import { stat } from 'node:fs/promises';
import path from 'node:path';

import { scopeKey, workspacePrefix, type ExternalScope } from './scope.js';

export interface ExtraDirsScope extends ExternalScope {
  /** 缺省即新任务的草稿（还没有会话）。 */
  readonly sessionId?: string | undefined;
}

export interface ExtraDirEntry {
  readonly path: string;
  /** 此刻是否存在且是可访问的目录；否则本轮跳过。 */
  readonly available: boolean;
}

const DRAFT = '_draft';
const DIR_LIMIT = 32;

function keyOf(scope: ExtraDirsScope): string {
  const leaf = scope.sessionId === undefined ? DRAFT : scopeKey(scope.sessionId);
  return `${workspacePrefix(scope)}/extra-dirs/${leaf}.json`;
}

/** 读清单：坏了当空（这是用户可重加的偏好，不该让会话发不出去）。 */
export async function readExtraDirs(docs: DocStore, scope: ExtraDirsScope): Promise<string[]> {
  const raw = await docs.read(keyOf(scope));
  if (raw === null) {
    return [];
  }
  try {
    const dirs = (JSON.parse(raw) as { dirs?: unknown }).dirs;
    return Array.isArray(dirs)
      ? dirs.filter((one): one is string => typeof one === 'string' && path.isAbsolute(one))
      : [];
  } catch {
    return [];
  }
}

async function writeExtraDirs(
  docs: DocStore,
  scope: ExtraDirsScope,
  dirs: readonly string[],
): Promise<void> {
  if (dirs.length === 0) {
    await docs.delete(keyOf(scope));
    return;
  }
  await docs.write(keyOf(scope), JSON.stringify({ dirs }));
}

async function exclusive<T>(docs: DocStore, scope: ExtraDirsScope, task: () => Promise<T>) {
  return docs.runExclusive === undefined ? task() : docs.runExclusive(keyOf(scope), task);
}

/** `dir` 是否就是 `root` 或在它之下。 */
export function within(root: string, dir: string): boolean {
  const relative = path.relative(root, dir);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

function normalized(dir: unknown): string {
  if (typeof dir !== 'string' || dir.includes('\0') || !path.isAbsolute(dir)) {
    throw new Error('请选择本机文件夹。');
  }
  return path.resolve(dir);
}

/**
 * 加一个目录。同一目录、或已知工作区（`workspaceRoot`）本身及其子目录不重复添加；交回加完后的清单。
 */
export async function addExtraDir(
  docs: DocStore,
  scope: ExtraDirsScope,
  dir: unknown,
  workspaceRoot?: string,
): Promise<string[]> {
  const next = normalized(dir);
  return exclusive(docs, scope, async () => {
    const dirs = await readExtraDirs(docs, scope);
    if (
      dirs.includes(next) ||
      (workspaceRoot !== undefined && within(workspaceRoot, next)) ||
      dirs.length >= DIR_LIMIT
    ) {
      return dirs;
    }
    const added = [...dirs, next];
    await writeExtraDirs(docs, scope, added);
    return added;
  });
}

export async function removeExtraDir(
  docs: DocStore,
  scope: ExtraDirsScope,
  dir: unknown,
): Promise<string[]> {
  const target = normalized(dir);
  return exclusive(docs, scope, async () => {
    const dirs = (await readExtraDirs(docs, scope)).filter((one) => one !== target);
    await writeExtraDirs(docs, scope, dirs);
    return dirs;
  });
}

async function isDirectory(dir: string): Promise<boolean> {
  try {
    return (await stat(dir)).isDirectory();
  } catch {
    return false;
  }
}

/** 清单连同每项此刻是否可用（界面标失效用）。 */
export async function extraDirEntries(dirs: readonly string[]): Promise<ExtraDirEntry[]> {
  return Promise.all(dirs.map(async (one) => ({ path: one, available: await isDirectory(one) })));
}

/** 这一轮交给本机程序的附加目录：跳过失效的，以及工作区本身或其子目录。 */
export async function usableExtraDirs(
  docs: DocStore,
  scope: ExtraDirsScope,
  workspaceRoot: string,
): Promise<string[]> {
  const entries = await extraDirEntries(await readExtraDirs(docs, scope));
  return entries
    .filter((entry) => entry.available && !within(workspaceRoot, entry.path))
    .map((entry) => entry.path);
}

/**
 * 新任务第一次绑定引擎时把工作区草稿收进这条会话（会话名下已有清单的不动），草稿随即清空。
 */
export async function adoptExtraDirsDraft(
  docs: DocStore,
  scope: ExternalScope & { readonly sessionId: string },
): Promise<void> {
  const draft: ExtraDirsScope = { userId: scope.userId, workspaceId: scope.workspaceId };
  await exclusive(docs, draft, async () => {
    const dirs = await readExtraDirs(docs, draft);
    if (dirs.length === 0) {
      return;
    }
    if ((await readExtraDirs(docs, scope)).length === 0) {
      await writeExtraDirs(docs, scope, dirs);
    }
    await writeExtraDirs(docs, draft, []);
  });
}

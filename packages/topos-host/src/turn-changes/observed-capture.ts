/**
 * **经平台写入端口的一轮**：写前观察者逐个文件留下改前内容，收场时读改后内容。
 *
 * 只认工作区根之下的落点：运行时自己的目录、临时目录不是用户的文件，撤销不该碰它们。
 * 单个文件超过 {@link FILE_LIMIT}、或这一轮改前改后合计超过 {@link TURN_LIMIT} 时整轮记为
 * 「无法完整记录」，不留半份快照——半份快照撤销出来的是一个从未存在过的工作区。
 */
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';

import type { WorkspaceWriteObserver } from '@topos/core';

import type { TurnChangeFile } from './store.js';

/** 单个文件的快照上限。 */
export const FILE_LIMIT = 1024 * 1024;
/** 一轮改前改后合计的快照上限。 */
export const TURN_LIMIT = 8 * 1024 * 1024;

export interface CapturedTurn {
  readonly files: readonly TurnChangeFile[];
  /** 改前内容是否完整留下。 */
  readonly complete: boolean;
  /** 这一轮是否确实改过文件（无法完整记录时据它决定要不要说出来）。 */
  readonly changed: boolean;
}

export const NO_CHANGES: CapturedTurn = { files: [], complete: true, changed: false };

/** 工作区内的相对路径（`/` 分隔）；不在工作区里即 `undefined`。 */
export function workspaceRelative(root: string, absolutePath: string): string | undefined {
  const relative = path.relative(root, absolutePath);
  if (relative === '' || relative.startsWith('..') || path.isAbsolute(relative)) {
    return undefined;
  }
  return relative.split(path.sep).join('/');
}

/** 读一份文件的字节；不存在即 `null`，超限即 `'too-large'`。 */
export async function snapshotOf(absolutePath: string): Promise<Buffer | null | 'too-large'> {
  let size: number;
  try {
    const info = await stat(absolutePath);
    if (!info.isFile()) {
      return 'too-large';
    }
    size = info.size;
  } catch {
    return null;
  }
  if (size > FILE_LIMIT) {
    return 'too-large';
  }
  try {
    return await readFile(absolutePath);
  } catch {
    return null;
  }
}

/** 两份快照一样吗（都不存在也算一样）。 */
export function sameContent(left: Buffer | null, right: Buffer | null): boolean {
  if (left === null || right === null) {
    return left === right;
  }
  return left.equals(right);
}

/** 把逐文件的改前改后合成一轮，并按整轮上限判完整。 */
export function capturedTurnOf(
  entries: readonly { path: string; before: Buffer | null; after: Buffer | null }[],
  complete: boolean,
): CapturedTurn {
  const changedEntries = entries.filter((entry) => !sameContent(entry.before, entry.after));
  const total = changedEntries.reduce(
    (sum, entry) => sum + (entry.before?.length ?? 0) + (entry.after?.length ?? 0),
    0,
  );
  const changed = changedEntries.length > 0;
  if (!complete || total > TURN_LIMIT) {
    return { files: [], complete: false, changed: changed || !complete };
  }
  return {
    files: changedEntries.map((entry) => ({
      path: entry.path,
      before: entry.before?.toString('base64') ?? null,
      after: entry.after?.toString('base64') ?? null,
    })),
    complete: true,
    changed,
  };
}

export class ObservedCapture {
  private readonly befores = new Map<string, Buffer | null>();
  private complete = true;
  /** 是否经观察者写过工作区里的文件（并发判定用）。 */
  wrote = false;

  constructor(private readonly root: string) {}

  readonly observer: WorkspaceWriteObserver = {
    beforeWrite: async (absolutePath) => {
      const relative = workspaceRelative(this.root, absolutePath);
      if (relative === undefined || this.befores.has(relative)) {
        return;
      }
      this.wrote = true;
      const before = await snapshotOf(absolutePath);
      if (before === 'too-large') {
        this.complete = false;
        this.befores.set(relative, null);
        return;
      }
      this.befores.set(relative, before);
    },
  };

  async finish(): Promise<CapturedTurn> {
    if (this.befores.size === 0) {
      return NO_CHANGES;
    }
    const entries: { path: string; before: Buffer | null; after: Buffer | null }[] = [];
    let complete = this.complete;
    for (const [relative, before] of this.befores) {
      const after = await snapshotOf(path.join(this.root, ...relative.split('/')));
      if (after === 'too-large') {
        complete = false;
        continue;
      }
      entries.push({ path: relative, before, after });
    }
    return capturedTurnOf(entries, complete);
  }
}

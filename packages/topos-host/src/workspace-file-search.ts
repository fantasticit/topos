/**
 * **`@` 引用时在整个工作区里检索文件。**
 *
 * 与 `workspace-files.ts` 是两件事：那一份只列 `uploads/`（用户交给模型的输入，按修改
 * 时间排、说得出没列全），这一份答的是「工作区里叫这个名字的文件在哪」——用户把一个
 * 代码仓库打开成工作区后，最常 `@` 的正是 `src/` 下面的东西。
 *
 * 三条边界：
 *
 * - **遵守 `.gitignore`，并且永远跳过 `.git` 与 `node_modules`**（规则子集见
 *   `gitignore-rules.ts`）。不跳的话，一个前端仓库里 `@index` 会被依赖目录里的几千份
 *   同名文件淹没。
 * - **有上限、有时限**：最多看 {@link SEARCH_MAX_ENTRIES} 项、最多走
 *   {@link SEARCH_TIMEOUT_MS} 毫秒，超出即停下并抬起 `truncated`；结果只回最相关的
 *   {@link SEARCH_RESULT_LIMIT} 条。广度优先，所以停下时浅层的都已看过。
 * - **只收普通文件**，目录与符号链接不列（判类型复用 `entryKindOf`，理由在那里）。
 *
 * 根目录读不出来照抛（与 `listWorkspaceFiles` 同一条纪律）；子目录读不出来（权限、
 * 竞态删除）跳过那一支——检索是尽力而为，一个受保护的子目录不该让整次 `@` 失败。
 */
import { readdir, readFile } from 'node:fs/promises';
import type { Dirent } from 'node:fs';
import path from 'node:path';

import { rankFileMatches } from '@topos/core/protocol';

import { isIgnored, parseIgnoreRules, type IgnoreRule } from './gitignore-rules.js';
import type { ToposHost } from './host.js';
import { entryKindOf } from './workspace-files.js';

export const SEARCH_RESULT_LIMIT = 50;
export const SEARCH_MAX_ENTRIES = 20_000;
export const SEARCH_TIMEOUT_MS = 1_500;

/** 无论 `.gitignore` 怎么写都不进去的目录。 */
const ALWAYS_SKIPPED = new Set(['.git', 'node_modules']);

export interface WorkspaceFileHit {
  /** 工作区相对路径，`/` 分隔。直接进消息里的 mention。 */
  readonly path: string;
  readonly name: string;
}

export interface WorkspaceFileSearch {
  readonly files: readonly WorkspaceFileHit[];
  /** 遍历因上限或时限停下，可能还有没看到的文件。 */
  readonly truncated: boolean;
}

export interface WorkspaceFileSearchOptions {
  readonly limit?: number;
  readonly maxEntries?: number;
  readonly timeoutMs?: number;
}

interface PendingDir {
  readonly dir: string;
  readonly rules: readonly IgnoreRule[];
}

interface Walk {
  readonly root: string;
  readonly deadline: number;
  readonly maxEntries: number;
  readonly queue: PendingDir[];
  readonly hits: WorkspaceFileHit[];
  visited: number;
  truncated: boolean;
}

async function rulesIn(absolute: string, dir: string): Promise<IgnoreRule[]> {
  try {
    return parseIgnoreRules(await readFile(path.join(absolute, '.gitignore'), 'utf8'), dir);
  } catch {
    return [];
  }
}

async function entriesOf(absolute: string, isRoot: boolean): Promise<Dirent[] | undefined> {
  try {
    const entries = await readdir(absolute, { withFileTypes: true });
    return entries.sort((left, right) => left.name.localeCompare(right.name));
  } catch (error: unknown) {
    if (isRoot) {
      throw error;
    }
    return undefined;
  }
}

async function visitEntry(
  walk: Walk,
  pending: PendingDir,
  rules: readonly IgnoreRule[],
  entry: Dirent,
): Promise<void> {
  const relative = pending.dir === '' ? entry.name : `${pending.dir}/${entry.name}`;
  const kind = await entryKindOf(entry, path.join(walk.root, relative)).catch(
    () => 'other' as const,
  );
  if (kind === 'directory') {
    if (!ALWAYS_SKIPPED.has(entry.name) && !isIgnored(rules, relative, true)) {
      walk.queue.push({ dir: relative, rules });
    }
    return;
  }
  if (kind === 'file' && !isIgnored(rules, relative, false)) {
    walk.hits.push({ path: relative, name: entry.name });
  }
}

/** 走一层目录；碰到上限或时限即抬起 `truncated` 并返回。 */
async function visitDir(walk: Walk, pending: PendingDir): Promise<void> {
  const absolute = path.join(walk.root, pending.dir);
  const entries = await entriesOf(absolute, pending.dir === '');
  if (entries === undefined) {
    return;
  }
  const rules = [...pending.rules, ...(await rulesIn(absolute, pending.dir))];
  for (const entry of entries) {
    walk.visited += 1;
    if (walk.visited > walk.maxEntries || Date.now() > walk.deadline) {
      walk.truncated = true;
      return;
    }
    await visitEntry(walk, pending, rules, entry);
  }
}

export async function searchWorkspaceFiles(
  root: string,
  query: string,
  options: WorkspaceFileSearchOptions = {},
): Promise<WorkspaceFileSearch> {
  const walk: Walk = {
    root,
    deadline: Date.now() + (options.timeoutMs ?? SEARCH_TIMEOUT_MS),
    maxEntries: options.maxEntries ?? SEARCH_MAX_ENTRIES,
    queue: [{ dir: '', rules: [] }],
    hits: [],
    visited: 0,
    truncated: false,
  };
  for (let next = walk.queue.shift(); next !== undefined; next = walk.queue.shift()) {
    await visitDir(walk, next);
    if (walk.truncated) {
      break;
    }
  }
  const ranked = rankFileMatches(walk.hits, query, (hit) => hit);
  return {
    files: ranked.slice(0, options.limit ?? SEARCH_RESULT_LIMIT),
    truncated: walk.truncated,
  };
}

/** 控制面那一档：按工作区标识找到根，再检索。 */
export async function searchWorkspaceFilesFor(
  host: Pick<ToposHost, 'workspaceOf'>,
  workspaceId: string,
  query: string,
): Promise<WorkspaceFileSearch> {
  const workspace = await host.workspaceOf(workspaceId);
  return searchWorkspaceFiles(workspace.scope.root, query);
}

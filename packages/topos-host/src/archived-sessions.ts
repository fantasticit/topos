import path from 'node:path';

import type { WorkspaceContext } from '@topos/core';
import { rememberHistoryRestoration } from './storage/restored-history.js';

/**
 * 一条会话**归过档**这件事，落在盘上就是这份标记。
 *
 * 它是任务列表与归档页共用的**同一个判据**：`restoredSessionsOf` 靠它把归档掉的挡在
 * 任务列表外，`archived-tasks.ts` 靠它把同一批捞出来。各写一份判据的漂移形态是
 * "两个列表里都没有，而字节还在盘上"——用户找不回来，也没有任何地方会报错。
 *
 * 内容是一份带归档时刻的 JSON。**旧值 `'1'` 必须照旧算数**：盘上已经有的那些是用户
 * 真的归过档的会话，读不动等于把它们放回任务列表，而用户按下去正是要把它们拿走。
 * 同理，内容坏掉时也按"归过档、但答不出时刻"处理——存在本身就是判据，能不能解析不是。
 */
export function archivedSessionKey(workspace: WorkspaceContext, sessionId: string): string {
  return path.join(workspace.scope.paths.sessions, sessionId, 'archived');
}

export async function markSessionArchived(
  workspace: WorkspaceContext,
  sessionId: string,
  archivedAt: number = Date.now(),
): Promise<void> {
  await workspace.process.docs.write(
    archivedSessionKey(workspace, sessionId),
    JSON.stringify({ archivedAt }),
  );
}

export async function isSessionArchived(
  workspace: WorkspaceContext,
  sessionId: string,
): Promise<boolean> {
  return workspace.process.docs.exists(archivedSessionKey(workspace, sessionId));
}

/**
 * 这条会话是**什么时候**归的档，答不出即 `undefined`。
 *
 * 不编一个时刻出来：归档页那一列宁可写「归档时间未知」，也不能把一份旧标记显示成
 * "刚刚归档"——那会让按时间倒序的列表把最老的记录顶到最前面。
 */
export async function archivedAtOf(
  workspace: WorkspaceContext,
  sessionId: string,
): Promise<number | undefined> {
  const raw = await workspace.process.docs.read(archivedSessionKey(workspace, sessionId));
  if (raw === null) {
    return undefined;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed === 'object' && parsed !== null) {
      const at = (parsed as { archivedAt?: unknown }).archivedAt;
      return typeof at === 'number' && Number.isFinite(at) ? at : undefined;
    }
  } catch {
    // 旧标记（字面量 `'1'`）与半份 JSON 都走这里：归过档，只是答不出时刻。
  }
  return undefined;
}

/** 撤掉标记。本来就没有时返回 `false`——恢复一条没归档的任务不是错误。 */
export async function clearSessionArchived(
  workspace: WorkspaceContext,
  sessionId: string,
  beforeRestore?: () => Promise<void>,
): Promise<boolean> {
  const key = archivedSessionKey(workspace, sessionId);
  if (!(await workspace.process.docs.exists(key))) {
    return false;
  }
  const restore = async () => {
    if (!(await workspace.process.docs.exists(key))) {
      return false;
    }
    await beforeRestore?.();
    await rememberHistoryRestoration(workspace, sessionId);
    return workspace.process.docs.delete(key);
  };
  return workspace.process.docs.runExclusive
    ? workspace.process.docs.runExclusive(key, restore)
    : restore();
}

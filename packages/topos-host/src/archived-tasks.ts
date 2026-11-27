import { clearTaskSnooze } from './task-organization.js';
import { listSessionEntries, listWorkspaceIds } from '@topos/core';

import { archivedAtOf, clearSessionArchived, isSessionArchived } from './archived-sessions.js';
import { HostError } from './errors.js';
import type { ToposHost } from './host.js';
import { isDerivedSessionId } from './session-logs.js';
import { readTaskTitle } from './task-title.js';

/**
 * 归档页上的一行。
 *
 * `title` / `createdAt` / `archivedAt` **都可以缺席**，而缺席各有各的意思：没说过话的
 * 会话没有标题、存储后端答不出写入时刻、旧标记里没记归档时刻。三样都由界面自己降级，
 * 这一层一个都不编——编出来的时刻会把最老的记录顶到按时间倒序的列表最前面。
 */
export interface ArchivedTask {
  readonly sessionId: string;
  readonly workspaceId: string;
  readonly title?: string;
  readonly createdAt?: number;
  readonly archivedAt?: number;
}

/**
 * 一页已归档任务，外加**哪几个工作区根本读不出来**。
 *
 * 后一位不能省：读不出来与"里面一条都没有"是两回事，而把前者显示成后者，用户看到的
 * 是"我归档的东西不见了"。界面据此在那一组上说「此工作区暂时无法读取」并留重试入口。
 */
export interface ArchivedTaskPage {
  readonly tasks: readonly ArchivedTask[];
  readonly unreadable: readonly string[];
}

/** 一次清空的战果。**失败的条数要单独报**：静默吞掉等于告诉用户"都删干净了"。 */
export interface PurgeOutcome {
  readonly deleted: number;
  readonly failed: number;
}

export interface ArchivedTaskRef {
  readonly sessionId: string;
  readonly workspaceId: string;
}

/**
 * 列出已归档任务。**不点名工作区即全部工作区**，与 `listSessions` 那条不带 scope 的
 * 早返回同一个立场：让一次读失败把整份清单变成空的，用户看到的是"东西没了"。
 *
 * 排序按归档时刻**从新到旧**——这一页回答的是"我刚收起来的那条在哪"。任务列表按创建
 * 时刻排（`session-order.ts` 的裁决），两处口径不同是因为两处的问题不同。
 * 答不出归档时刻的排在最后：那是盘上的旧标记，不是刚归的档。
 */
export async function listArchivedTasks(
  host: ToposHost,
  workspaceId?: string,
): Promise<ArchivedTaskPage> {
  const targets =
    workspaceId === undefined ? await listWorkspaceIds(host.process, host.userId) : [workspaceId];
  const tasks: ArchivedTask[] = [];
  const unreadable: string[] = [];
  for (const target of targets) {
    try {
      tasks.push(...(await archivedOf(host, target)));
    } catch {
      unreadable.push(target);
    }
  }
  return { tasks: byArchivedAt(tasks), unreadable };
}

async function archivedOf(host: ToposHost, workspaceId: string): Promise<readonly ArchivedTask[]> {
  const workspace = await host.workspaceOf(workspaceId);
  const out: ArchivedTask[] = [];
  for (const entry of await listSessionEntries(workspace)) {
    // 与任务列表同一条判据（`restoredSessionsOf`）：派生运行与成员跑在自己的会话上，
    // 列出来就是几条用户从没开过的裸 uuid。
    if (isDerivedSessionId(entry.sessionId)) {
      continue;
    }
    if (!(await isSessionArchived(workspace, entry.sessionId))) {
      continue;
    }
    const archivedAt = await archivedAtOf(workspace, entry.sessionId);
    const title = await readTaskTitle(host, { workspaceId, sessionId: entry.sessionId });
    out.push({
      sessionId: entry.sessionId,
      workspaceId,
      ...(title === undefined ? {} : { title }),
      ...(entry.createdAt === undefined ? {} : { createdAt: entry.createdAt }),
      ...(archivedAt === undefined ? {} : { archivedAt }),
    });
  }
  return out;
}

function byArchivedAt(tasks: readonly ArchivedTask[]): readonly ArchivedTask[] {
  return [...tasks].sort((left, right) => {
    if (left.archivedAt === right.archivedAt) {
      return 0;
    }
    if (left.archivedAt === undefined) {
      return 1;
    }
    if (right.archivedAt === undefined) {
      return -1;
    }
    return right.archivedAt - left.archivedAt;
  });
}

/** 撤掉归档标记。会话回到任务列表（`restoredSessionsOf` 会把它捞回来），日志一个字节不动。 */
export async function unarchiveTask(
  host: ToposHost,
  ref: ArchivedTaskRef,
): Promise<{ sessionId: string }> {
  const workspace = await host.workspaceOf(ref.workspaceId);
  await clearSessionArchived(workspace, ref.sessionId);
  await clearTaskSnooze(host, ref);
  return { sessionId: ref.sessionId };
}

/**
 * **永久删除**：这个 change 里唯一真正拿走字节的动作。
 *
 * 两条守卫，各对应一种真实事故：
 *
 * - **没归过档的删不动。** 一个传错的会话标识不该把用户正开着的对话删掉；归档是这条路
 *   唯一的入口，而归档本身可撤销。
 * - **存储答不出 `drop` 就明说删不掉。** `EventStore.drop` 是可选能力。删不掉却回一句
 *   "已删除"，用户下次打开会看见它原样躺在归档页里，而没有任何地方报过错。
 *
 * 只删这条会话的事件流与它的归档标记。**它产生的文件与产物不碰**——那些归资料库自己的
 * 删除入口管，确认弹窗里也是这么向用户承诺的。
 */
export async function deleteArchivedTask(
  host: ToposHost,
  ref: ArchivedTaskRef,
): Promise<{ deleted: true }> {
  const workspace = await host.workspaceOf(ref.workspaceId);
  if (!(await isSessionArchived(workspace, ref.sessionId))) {
    throw new HostError(
      'NOT_ARCHIVED',
      '该任务不在已归档任务中，无法永久删除。它可能已经被恢复或删除；' +
        '请关闭并重新打开「已归档任务」查看最新列表。',
    );
  }
  if (typeof workspace.events.drop !== 'function') {
    throw new HostError(
      'DROP_UNSUPPORTED',
      '当前存储方式不支持删除任务记录，该任务仍保留在已归档任务中。' +
        '可以先恢复这条任务继续使用它。',
    );
  }
  await workspace.events.drop(ref.sessionId);
  await clearSessionArchived(workspace, ref.sessionId);
  return { deleted: true };
}

/**
 * 清空**当前范围内**的已归档任务：不点名工作区即全部工作区。
 *
 * 范围与 {@link listArchivedTasks} 一字不差，因为界面上那颗「全部删除」删的就是此刻
 * 列表里的那些。看得见什么就删什么——另立一套范围的形态是"其实还删了你没看见的那些"。
 *
 * 一条删不掉不连累其余，但**失败要计数**（`PurgeOutcome`）：静默跳过等于说"都删干净了"。
 */
export async function purgeArchivedTasks(
  host: ToposHost,
  workspaceId?: string,
): Promise<PurgeOutcome> {
  const page = await listArchivedTasks(host, workspaceId);
  let deleted = 0;
  let failed = 0;
  for (const task of page.tasks) {
    try {
      await deleteArchivedTask(host, { sessionId: task.sessionId, workspaceId: task.workspaceId });
      deleted += 1;
    } catch {
      failed += 1;
    }
  }
  return { deleted, failed };
}

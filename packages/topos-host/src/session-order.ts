/**
 * **任务列表按什么排。**
 *
 * 排序键是**创建时刻**，不是最后活动时刻：一条去年的对话不该因为今天被看了一眼
 * 就跳到最前面，而列表本身是用户找"我刚才开的那件事"用的。
 *
 * 摆在这里而不是 `host.ts` 里，是因为它是纯的：给一串会话，答出它们的先后。
 * 那一层要开工作区、读盘、判归档，验一次顺序得先把这些都铺出来。
 */
import type { SessionEntry } from '@topos/core';

import { isDerivedSessionId } from './session-logs.js';
import type { HostSession } from './types.js';

/**
 * 按创建时刻**从新到旧**排。
 *
 * **答不出时刻的排在最后，且它们之间维持原有次序**（`sort` 在 V8 上是稳定的）。
 * 排最后而不是最前，判据是这一位缺席的两种真实情形：存储后端没有 `stat`
 * 这项可选能力，或那条会话的日志目录读不出来——两者都意味着它是盘上的老记录，
 * 而不是刚建的那条（刚建的那条时刻由内存表当场记下，一定有）。
 */
export function byRecency(sessions: readonly HostSession[]): readonly HostSession[] {
  return [...sessions].sort((left, right) => {
    if (left.createdAt === right.createdAt) {
      return 0;
    }
    if (left.createdAt === undefined) {
      return 1;
    }
    if (right.createdAt === undefined) {
      return -1;
    }
    return right.createdAt - left.createdAt;
  });
}

/**
 * 给一条会话盖上它的创建时刻。**盘上那份优先**。
 *
 * 优先级不能反过来：内存表里的时刻对"接管回来"的会话是**接管那一刻**
 * （`adoptIfOnDisk` 走的就是这条路），拿它当创建时刻，用户点开一条去年的对话
 * 就会看到它跳到今天新建的任务前面。盘上第一份字节的写入时刻才是这条会话真正开始
 * 的时候。
 *
 * 两边都没有就原样返回：不编一个时刻出来，缺席由 `byRecency` 负责降级。
 */
export function withCreatedAt(session: HostSession, diskCreatedAt?: number): HostSession {
  const createdAt = diskCreatedAt ?? session.createdAt;
  if (createdAt === undefined || createdAt === session.createdAt) {
    return session;
  }
  return { ...session, createdAt };
}

/**
 * 盘上有日志、内存里却没有的那些会话——**把它们也摆进列表**。
 *
 * 会话表是纯内存的，sidecar 一重启就空了；这一批是"昨天的对话"。三条过滤，
 * 每一条都对应过一次实测事故：内存里已经有的不重复（`known`）、派生出来的一律不列
 * （派生运行与组内成员跑在自己的会话上，列出来就是几条用户从没开过的裸 uuid）、
 * 归档掉的不许再冒回来（用户按下去就是要把它拿走）。
 */
export async function restoredSessionsOf(options: {
  readonly historical: readonly SessionEntry[];
  readonly workspaceId: string;
  readonly known: ReadonlySet<string>;
  readonly isArchived: (sessionId: string) => Promise<boolean>;
}): Promise<readonly HostSession[]> {
  const restored: HostSession[] = [];
  for (const entry of options.historical) {
    if (options.known.has(entry.sessionId) || isDerivedSessionId(entry.sessionId)) {
      continue;
    }
    if (await options.isArchived(entry.sessionId)) {
      continue;
    }
    restored.push(
      withCreatedAt(
        {
          sessionId: entry.sessionId,
          workspaceId: options.workspaceId,
          phase: 'idle',
          statusRevision: 0,
        },
        entry.createdAt,
      ),
    );
  }
  return restored;
}

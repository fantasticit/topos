import { listSessionEntries, type SessionEntry } from '@topos/core';
import type { ToposHost } from './host.js';
import type { HostSession } from './types.js';
import { byRecency, restoredSessionsOf, withCreatedAt } from './session-order.js';
import { isDerivedSessionId, titledSessions } from './session-logs.js';
import { isSessionArchived } from './archived-sessions.js';
import { openHostPluginUserScope } from './plugin-data-scopes.js';
import { withPluginSessionPresentation } from './plugin-session-presentation.js';

/** 插件投影说「不进列表」的会话（U20 `hidden`）；宿主不问是谁、为什么。 */
const listed = (session: HostSession) => session.presentation?.hidden !== true;

/** 不点名工作区那一路不带标题与展示字段，只按展示判定过滤隐藏会话。 */
async function withoutHidden(
  host: ToposHost,
  sessions: readonly HostSession[],
): Promise<readonly HostSession[]> {
  const kept: HostSession[] = [];
  for (const session of sessions) {
    if (listed(await withPluginSessionPresentation(host, session))) {
      kept.push(session);
    }
  }
  return kept;
}

/** 历史及展示字段读取完毕后，以当前内存相位和运行标识收尾。 */
export function withCurrentSessionStatus(
  host: ToposHost,
  sessions: readonly HostSession[],
): readonly HostSession[] {
  return sessions.map((session) => {
    const current = host.sessions.get(session.sessionId);
    return current?.workspaceId === session.workspaceId
      ? {
          ...session,
          phase: current.phase,
          run: current.run,
          statusRevision: current.statusRevision,
        }
      : session;
  });
}

export async function listHostSessions(
  host: ToposHost,
  workspaceId?: string,
  options: { includeHidden?: boolean } = {},
): Promise<readonly HostSession[]> {
  await openHostPluginUserScope(host);
  const visible = (one: HostSession) => !isDerivedSessionId(one.sessionId);
  const all = host.sessions.list().filter(visible);
  const target = workspaceId ?? host.selectedWorkspaceId;
  if (target === null || target === undefined) {
    return withCurrentSessionStatus(
      host,
      byRecency(options.includeHidden ? all : await withoutHidden(host, all)),
    );
  }
  /*
   * **内存里那一批也要按工作区收口。**
   *
   * 此前只有盘上恢复的那半边按 `target` 取，`live` 原样并进结果——于是同一条正开着的
   * 会话出现在**每一个**工作区的任务列表里。实测形态：切到一个空工作区，侧栏「任务 (1)」
   * 摆着一条，点进去是上一个工作区的对话正文。
   *
   * 界面那一侧本来是对的（换工作区会清 `currentSessionId`、那次 `session.list` 也带了
   * scope），所以这个 bug 只可能从这里出来。
   *
   * **不点名工作区时仍报全部**（上面那个早返回）：那不是遗漏，是 `host-commands.ts`
   * 开场那次刻意不带 scope——工作区列表读失败、或这台机器还没建过工作区却已经有会话
   * 在跑时，让它们因为一个空列表从界面上消失，用户看到的是「任务不见了」。
   */
  const live = all.filter((one) => one.workspaceId === target);
  const known = new Set(live.map((session) => session.sessionId));
  let workspace;
  let historical: readonly SessionEntry[] = [];
  try {
    workspace = await host.workspaceOf(target);
    historical = await listSessionEntries(workspace);
  } catch {
    // 工作区打不开（被删了、还没建）时只报内存那一份：一次列表失败
    // 不该让整个客户端起不来。
    return withCurrentSessionStatus(
      host,
      byRecency(options.includeHidden ? live : await withoutHidden(host, live)),
    );
  }
  const restored = await restoredSessionsOf({
    historical,
    workspaceId: target,
    known,
    isArchived: async (sessionId) => isSessionArchived(workspace, sessionId),
  });
  /*
   * **内存里那一批的时刻也以盘上为准。** 被接管回来的历史会话（`adoptIfOnDisk`）
   * 在内存表里记的是接管那一刻——照它排的话，用户点开一条去年的对话，它会当场
   * 跳到今天新建的任务前面。
   */
  const diskAt = new Map(historical.map((entry) => [entry.sessionId, entry.createdAt]));
  const dated = live.map((one) => withCreatedAt(one, diskAt.get(one.sessionId)));
  const titled = await titledSessions(
    host,
    target,
    byRecency([...dated, ...restored].filter(visible)),
  );
  return withCurrentSessionStatus(host, options.includeHidden ? titled : titled.filter(listed));
}

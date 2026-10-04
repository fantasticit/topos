import { listSessionEntries, type SessionEntry } from '@topos/core';
import type { ToposHost } from './host.js';
import type { HostSession } from './types.js';
import { byRecency, restoredSessionsOf, withCreatedAt } from './session-order.js';
import { isDerivedSessionId, titledSessions } from './session-logs.js';
import { isSessionArchived } from './archived-sessions.js';
import { withSessionEngine } from './external-agent-session.js';
import { externalRuntimeFor, externalRuntimeIfOpen } from './external-agent-runtime.js';
import { sessionCacheKey } from '@topos/plugin-external-agent';
import { openHostPluginUserScope } from './plugin-data-scopes.js';
export async function listHostSessions(
  host: ToposHost,
  workspaceId?: string,
): Promise<readonly HostSession[]> {
  await openHostPluginUserScope(host);
  const runtime = externalRuntimeIfOpen(host);
  const tasks = runtime === undefined ? [] : await externalTasksForListing(runtime);
  const externalOwners = new Set(
    tasks
      .filter((task) => task.delivery === 'conversation')
      .map((task) => sessionCacheKey(task.workspaceId, task.ownerSessionId)),
  );
  const markOwner = (session: HostSession): HostSession =>
    externalOwners.has(sessionCacheKey(session.workspaceId, session.sessionId))
      ? { ...session, hasExternalTasks: true }
      : session;
  const hidden = new Set(
    tasks
      .filter((task) => task.delivery === 'conversation')
      .map((task) => sessionCacheKey(task.workspaceId, task.sessionId)),
  );
  const visible = (one: HostSession) =>
    !isDerivedSessionId(one.sessionId) &&
    !hidden.has(sessionCacheKey(one.workspaceId, one.sessionId));
  const all = host.sessions.list().filter(visible).map(markOwner);
  const target = workspaceId ?? host.selectedWorkspaceId;
  if (target === null || target === undefined) {
    return byRecency(all);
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
    return byRecency(live);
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
  return Promise.all(
    (await titledSessions(host, target, byRecency([...dated, ...restored].filter(visible)))).map(
      (session) => withSessionEngine(host, markOwner(session)),
    ),
  );
}

async function externalTasksForListing(runtime: ReturnType<typeof externalRuntimeFor>) {
  try {
    await runtime.ready;
    return await runtime.listTasks();
  } catch (error) {
    process.stderr.write(`外部任务索引暂不可用：${String(error)}\n`);
    return [];
  }
}

/**
 * **C8-6 删除**：外部 Agent 在会话列表与会话创建上留给 App 的那几格（`engine`、
 * `hasExternalTasks`）与 `session.create` 的 `engine` 绑定入口。
 *
 * 它们是 App 现有绑定流程与任务入口读的 DTO，改掉要先出绑定流程的 UX 初稿（C8-6）；本片
 * 只把它们收进这一处，会话输入、队列、隐藏与复用判断都已经经通用原语归插件所有
 * （`session-input-claim.ts`、`plugin-session-presentation.ts`）。
 */
import { realpath, stat } from 'node:fs/promises';
import { sessionHolderEvent, sessionHolderOf } from '@topos/core';
import {
  bindExternalSession,
  EXTERNAL_AGENT_PLUGIN_ID,
  readExternalBinding,
  readExternalConfig,
  sessionCacheKey,
  type ExternalScope,
  type ExternalSessionSelection,
} from '@topos/plugin-external-agent';
import type { ToposHost } from './host.js';
import type { HostSession } from './types.js';
import { externalRuntimeFor, externalRuntimeIfOpen } from './external-agent-runtime.js';
import { enabledCapabilitiesOf } from './run-host-tools.js';

function externalScopeFor(
  host: ToposHost,
  sessionId: string,
  workspaceId?: string,
): ExternalScope | undefined {
  const selected =
    workspaceId ?? host.sessions.get(sessionId)?.workspaceId ?? host.selectedWorkspaceId;
  return selected === null || selected === undefined
    ? undefined
    : { userId: host.userId, workspaceId: selected };
}

export async function withSessionEngine(
  host: ToposHost,
  session: HostSession,
): Promise<HostSession> {
  const binding = await readExternalBinding(
    host.process.docs,
    session.sessionId,
    externalScopeFor(host, session.sessionId, session.workspaceId),
  );
  return binding === undefined
    ? session
    : { ...session, engine: { agent: binding.agent, project: binding.project } };
}

export async function configureExternalSession(
  host: ToposHost,
  session: HostSession,
  selection: ExternalSessionSelection | undefined,
): Promise<void> {
  if (selection === undefined) {
    return;
  }
  if (!(await enabledCapabilitiesOf(host)).has('external-agent')) {
    throw new Error('Agent 运行时插件已停用。');
  }
  const profile = (await readExternalConfig(host.process.docs)).profiles.find(
    (item) => item.id === selection.agent && item.enabled,
  );
  if (profile === undefined) {
    throw new Error('Agent 运行时档案不存在或已停用。');
  }
  const project = await realpath(selection.project);
  if (!(await stat(project)).isDirectory()) {
    throw new Error('请选择现有项目目录。');
  }
  const context = await externalRuntimeFor(host).openSession(
    session.workspaceId,
    session.sessionId,
  );
  const binding = await readExternalBinding(
    host.process.docs,
    session.sessionId,
    externalScopeFor(host, session.sessionId, session.workspaceId),
  );
  const records = await context.log.records();
  if (binding === undefined && records.length > 0) {
    throw new Error('已有原生会话不能切换执行引擎，请创建新会话。');
  }
  /*
   * **绑定这一刻就写归属**（design §23.15 S-APP-12）：先写归属事实、再落绑定。只在第一次认领时
   * 写的话，「绑定之后还没说过一句就停用插件」那条会话的首句会落到主模型上。
   */
  if (sessionHolderOf(records) === undefined) {
    await context.log.append([sessionHolderEvent(EXTERNAL_AGENT_PLUGIN_ID, Date.now())]);
  }
  await bindExternalSession(host.process.docs, {
    engine: 'external',
    userId: host.userId,
    workspaceId: session.workspaceId,
    sessionId: session.sessionId,
    agent: profile.id,
    project,
    ...(binding?.taskId === undefined ? {} : { taskId: binding.taskId }),
  });
  await context.log.append([
    {
      type: 'extension',
      extType: 'topos.external-agent.binding',
      payload: { agent: profile.id, project },
      at: Date.now(),
    },
  ]);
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

/** 会话列表上的两格旧 DTO：发起过对话任务的会话标 `hasExternalTasks`，绑定会话带 `engine`。 */
export async function legacyExternalListing(host: ToposHost) {
  const runtime = externalRuntimeIfOpen(host);
  const tasks = runtime === undefined ? [] : await externalTasksForListing(runtime);
  const owners = new Set(
    tasks
      .filter((task) => task.delivery === 'conversation')
      .map((task) => sessionCacheKey(task.workspaceId, task.ownerSessionId)),
  );
  const mark = (session: HostSession): HostSession =>
    owners.has(sessionCacheKey(session.workspaceId, session.sessionId))
      ? { ...session, hasExternalTasks: true }
      : session;
  return {
    mark,
    decorate: (session: HostSession) => withSessionEngine(host, mark(session)),
  };
}

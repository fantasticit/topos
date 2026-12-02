/**
 * **经通用平台原语观察本机编程助手插件的状态**（硬切 C8-7；读任务的控制方法已删）。
 *
 * 宿主不再替本插件发布运行时门面，插件也不再对外提供读任务的控制方法：引擎每一轮的结局
 * 从会话日志里平台记的运行收场读（按轮执行时平台为认领的一轮写 `run.settled`，带认领者标识），
 * 插件运行时在不在从它的任务变化主题能不能订阅读，会话日志经通用的工作区上下文打开，工作项
 * 经工作项插件自己的存储读——都是真实组合根下产品走的那条路。
 */
import { openSessionContext, type RunStatus, type SessionContext } from '@topos/core';
import { readExternalBinding } from '@topos/plugin-local-engines';
import {
  applyWorkOperation,
  createWorkMutationCoordinator,
  createWorkStore,
  workRootOf,
  type WorkStore,
} from '@topos/plugin-work';

import type { ToposHost } from '@/host.js';
import { createPluginTopicSession } from '@/plugin-topic-session.js';

import { EXTERNAL_AGENT_OWNER as OWNER } from './external-engine-submit.js';

const TASKS_TOPIC = 'local-engines.tasks.changed';

/** 会话日志经通用工作区上下文打开（与宿主、插件读的是同一份）。 */
export async function sessionOf(
  host: ToposHost,
  workspaceId: string,
  sessionId: string,
): Promise<SessionContext> {
  return openSessionContext(await host.workspaceOf(workspaceId), { sessionId });
}

/** 本插件按轮执行过的每一轮的收场结局（平台记账，按先后）。 */
export async function engineTurnStatuses(
  host: ToposHost,
  sessionId: string,
  workspaceId = 'workspace',
): Promise<readonly RunStatus[]> {
  const records = await (await sessionOf(host, workspaceId, sessionId)).log.records();
  return records.flatMap(({ value }) =>
    value.type === 'run.settled' && value.claimedBy === OWNER ? [value.status] : [],
  );
}

/** 最近一轮的收场结局；还没有收场的一轮即 `undefined`。 */
export async function lastEngineTurn(
  host: ToposHost,
  sessionId: string,
  workspaceId = 'workspace',
): Promise<RunStatus | undefined> {
  return (await engineTurnStatuses(host, sessionId, workspaceId)).at(-1);
}

/** 这条会话当前引擎绑定着的任务标识（经插件公开的绑定读取函数）。 */
export async function engineTaskIdOf(
  host: ToposHost,
  sessionId: string,
  workspaceId = 'workspace',
): Promise<string | undefined> {
  const binding = await readExternalBinding(host.process.docs, sessionId, {
    userId: host.userId,
    workspaceId,
  });
  return binding?.taskId;
}

/**
 * 插件运行时此刻在不在：订阅它的任务变化主题，开得了即在；插件停用、作用域已关时主题当场关上。
 */
export async function engineRuntimeAvailable(host: ToposHost): Promise<boolean> {
  let settle: (open: boolean) => void = () => undefined;
  const outcome = new Promise<boolean>((resolve) => {
    settle = resolve;
  });
  const topics = createPluginTopicSession(host, (frame) => {
    if (frame.type === 'plugin-subscription-opened') {
      settle(true);
    }
    if (frame.type === 'plugin-subscription-closed') {
      settle(false);
    }
  });
  topics.handle({
    type: 'plugin-subscribe',
    requestId: 'engine-runtime-probe',
    pluginId: OWNER,
    topic: TASKS_TOPIC,
  });
  try {
    return await outcome;
  } finally {
    await topics.close();
  }
}

/** 会话的工作项，经工作项插件自己的存储读（与 owner 落盘的是同一份）。 */
export async function workOf(
  host: ToposHost,
  workspaceId: string,
  sessionId: string,
): Promise<WorkStore> {
  const session = await sessionOf(host, workspaceId, sessionId);
  const storage = session.workspace.process.storage.createEventStore(
    workRootOf(session.workspace.scope.dir),
  );
  return createWorkStore({
    session: {
      sessionId,
      streamId: `session-${sessionId}`,
      store: storage,
    },
    workspaceStore: storage,
    applyOperation: applyWorkOperation,
    coordinator: createWorkMutationCoordinator(),
  });
}

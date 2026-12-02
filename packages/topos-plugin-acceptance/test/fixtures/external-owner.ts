/**
 * **经 owner 的控制方法与通用平台原语读写本机编程助手插件的状态**（硬切 C8-7）。
 *
 * 宿主不再替本插件发布运行时门面，验收用例也就不再从宿主手里拿它：任务与日志
 * 一律经 `plugin.call` 打到 owner 自己的控制方法，会话日志经通用的工作区上下文打开，工作项
 * 经工作项插件自己的存储读——三条都是真实组合根下产品走的那条路。
 */
import { openSessionContext, type SessionContext } from '@topos/core';
import type { ExternalHostFacade, ExternalTask } from '@topos/plugin-local-engines';
import {
  applyWorkOperation,
  createWorkMutationCoordinator,
  createWorkStore,
  workRootOf,
  type WorkStore,
} from '@topos/plugin-work';

import { dispatchControl } from '@/control.js';
import type { ToposHost } from '@/host.js';

import { EXTERNAL_AGENT_OWNER as OWNER } from './external-engine-submit.js';

export async function externalCall<T>(
  host: ToposHost,
  method: string,
  params: Record<string, unknown>,
): Promise<T> {
  const response = (await dispatchControl(host, {
    jsonrpc: '2.0',
    id: method,
    method: 'plugin.call',
    params: { pluginId: OWNER, method, params },
  })) as { readonly result?: T; readonly error?: unknown };
  if (!('result' in response)) {
    throw new Error(`插件控制调用失败：${JSON.stringify(response.error)}`);
  }
  return response.result as T;
}

const scoped = (sessionId: string, workspaceId?: string) => ({
  sessionId,
  ...(workspaceId === undefined ? {} : { workspaceId }),
});

/** 本插件此刻记着的任务；经 owner 控制方法，等价于界面任务列表取数的那一条。 */
export function externalTasks(
  host: ToposHost,
  sessionId: string,
  workspaceId?: string,
): Promise<readonly ExternalTask[]> {
  return externalCall(host, 'local-engines.tasks', scoped(sessionId, workspaceId));
}

export function externalTask(
  host: ToposHost,
  taskId: string,
  sessionId: string,
  workspaceId?: string,
): Promise<ExternalTask> {
  return externalCall(host, 'local-engines.inspect', {
    taskId,
    ...scoped(sessionId, workspaceId),
  });
}

export function externalTaskLog(
  host: ToposHost,
  task: ExternalTask,
  after = 0,
): ReturnType<ExternalHostFacade['readTaskLog']> {
  return externalCall(host, 'local-engines.logs', {
    taskId: task.id,
    sessionId: task.ownerSessionId,
    workspaceId: task.workspaceId,
    after,
  });
}

export function externalTaskInput(
  host: ToposHost,
  task: ExternalTask,
  instructionId: string,
): Promise<string> {
  return externalCall(host, 'local-engines.input', {
    taskId: task.id,
    sessionId: task.ownerSessionId,
    workspaceId: task.workspaceId,
    instructionId,
  });
}

/** 会话日志经通用工作区上下文打开（与宿主、插件读的是同一份）。 */
export async function sessionOf(
  host: ToposHost,
  workspaceId: string,
  sessionId: string,
): Promise<SessionContext> {
  return openSessionContext(await host.workspaceOf(workspaceId), { sessionId });
}

/** 任务派活会话的工作项，经工作项插件自己的存储读（与 owner 落盘的是同一份）。 */
export async function workOf(host: ToposHost, task: ExternalTask): Promise<WorkStore> {
  const session = await sessionOf(host, task.workspaceId, task.ownerSessionId);
  const storage = session.workspace.process.storage.createEventStore(
    workRootOf(session.workspace.scope.dir),
  );
  return createWorkStore({
    session: {
      sessionId: task.ownerSessionId,
      streamId: `session-${task.ownerSessionId}`,
      store: storage,
    },
    workspaceStore: storage,
    applyOperation: applyWorkOperation,
    coordinator: createWorkMutationCoordinator(),
  });
}

/** 任务记下的正文（结论、交付输入）存在内容寻址存储里；经通用 BlobStore 读回。 */
export async function blobText(
  host: ToposHost,
  ref: { readonly locator: string },
): Promise<string> {
  return new TextDecoder().decode(await host.process.blobs.get(ref.locator));
}

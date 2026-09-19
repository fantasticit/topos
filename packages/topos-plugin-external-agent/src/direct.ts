import { sessionCacheKey, scopeKey, workspacePrefix } from './scope.js';
import type { AgentProfile } from './ports.js';
import type { ExternalManager } from './task-manager.js';
import type { AuthorizeTask, ExternalTask } from './task-types.js';
import { bindExternalSession, readExternalBinding } from './session-binding.js';

/** 首条指令完成绑定后才接受下一条，避免授权期间连续提交创建两个任务。 */
export function createDirectSubmitter(
  manager: ExternalManager,
  profiles: () => Promise<readonly AgentProfile[]>,
) {
  const pending = new Map<string, Promise<unknown>>();
  return (
    sessionId: string,
    workspaceId: string,
    text: string,
    authorize: AuthorizeTask,
    signal?: AbortSignal,
    inputId?: string,
  ): Promise<ExternalTask> => {
    const cacheKey = sessionCacheKey(workspaceId, sessionId);
    const previous = pending.get(cacheKey) ?? Promise.resolve();
    const result = previous
      .catch(() => undefined)
      .then(() =>
        submitExclusive(manager, sessionId, workspaceId, async () => {
          if (signal?.aborted === true) {
            throw new Error('提交已取消，请重新发送指令。');
          }
          const binding = await readExternalBinding(manager.options.docs, sessionId, {
            userId: manager.options.userId,
            workspaceId,
          });
          if (binding === undefined) {
            throw new Error('当前会话没有绑定外部执行引擎。');
          }
          if (binding.taskId !== undefined) {
            return manager.send(binding.taskId, sessionId, text, authorize, inputId, workspaceId);
          }
          const profile = (await profiles()).find(
            (item) => item.id === binding.agent && item.enabled,
          );
          if (profile === undefined) {
            throw new Error('会话绑定的 Agent 运行时不存在或已停用。');
          }
          const task = await manager.dispatch(
            {
              ownerSessionId: sessionId,
              sessionId,
              workspaceId: binding.workspaceId,
              profile,
              project: binding.project,
              text,
              ...(inputId === undefined ? {} : { inputId }),
            },
            authorize,
          );
          await bindExternalSession(manager.options.docs, { ...binding, taskId: task.id });
          return task;
        }),
      );
    pending.set(cacheKey, result);
    void result
      .finally(() => {
        if (pending.get(cacheKey) === result) {
          pending.delete(cacheKey);
        }
      })
      .catch(() => undefined);
    return result;
  };
}

function submitExclusive<T>(
  manager: ExternalManager,
  sessionId: string,
  workspaceId: string,
  action: () => Promise<T>,
): Promise<T> {
  const exclusive = manager.options.docs.runExclusive;
  if (exclusive === undefined) {
    throw new Error('外部会话提交需要互斥存储。');
  }
  return exclusive.call(
    manager.options.docs,
    `${workspacePrefix({ userId: manager.options.userId, workspaceId })}/submissions/${scopeKey(sessionId)}.json`,
    action,
  ) as Promise<T>;
}

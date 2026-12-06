import type { DocStore } from '@topos/core';

import { usableExtraDirs } from './extra-dirs.js';
import { sessionCacheKey, scopeKey, workspacePrefix } from './scope.js';
import {
  engineDispatchFields,
  retargetEngineAccess,
  retargetEnginePersona,
} from './engine/engine-task.js';
import type { ExternalManager } from './task-manager.js';
import type {
  AuthorizeTask,
  ExternalContextFragment,
  ExternalPersona,
  ExternalTask,
} from './task-types.js';
import {
  bindExternalSession,
  readExternalBinding,
  type ExternalSessionBinding,
} from './session-binding.js';

export interface PreparedDirectInput {
  readonly deliveredText: string;
  readonly sourceText: string;
  /** 这条会话召唤的人格（平台随引擎选择交来）；缺省即没有召唤。 */
  readonly persona?: ExternalPersona | undefined;
  /** 平台为这一句收齐的上下文片段；只属于这一句，随指令进投递包。 */
  readonly context?: readonly ExternalContextFragment[] | undefined;
}

/** 首条指令完成绑定后才接受下一条，避免授权期间连续提交创建两个任务。 */
export function createDirectSubmitter(manager: ExternalManager) {
  const pending = new Map<string, Promise<unknown>>();
  return (
    sessionId: string,
    workspaceId: string,
    text: string | (() => Promise<PreparedDirectInput>),
    authorize: AuthorizeTask,
    signal?: AbortSignal,
    inputId?: string,
    expectedBinding?: ExternalSessionBinding,
  ): Promise<ExternalTask> => {
    const cacheKey = sessionCacheKey(workspaceId, sessionId);
    const previous = pending.get(cacheKey) ?? Promise.resolve();
    const result = previous
      .catch(() => undefined)
      .then(() =>
        runExternalSubmissionExclusive(
          manager.options.docs,
          manager.options.userId,
          sessionId,
          workspaceId,
          async () => {
            if (submissionAborted(signal)) {
              throw new Error('提交已取消，请重新发送指令。');
            }
            const prepared =
              typeof text === 'string' ? { deliveredText: text, sourceText: text } : await text();
            if (submissionAborted(signal)) {
              throw new Error('提交已取消，请重新发送指令。');
            }
            const binding = await readExternalBinding(manager.options.docs, sessionId, {
              userId: manager.options.userId,
              workspaceId,
            });
            if (binding === undefined) {
              throw new Error('当前会话没有绑定外部执行引擎。');
            }
            if (expectedBinding !== undefined && !sameSelection(binding, expectedBinding)) {
              throw new Error('会话绑定已变更；这条输入没有发送，请重新提交。');
            }
            // 附加目录（E8）：每轮按会话清单取此刻可用的，失效的本轮跳过。
            const extraDirs = await usableExtraDirs(
              manager.options.docs,
              { userId: manager.options.userId, workspaceId, sessionId },
              binding.project,
            );
            if (binding.taskId !== undefined) {
              await retargetEngineAccess(manager, binding, binding.taskId, extraDirs);
              if (binding.engineModel !== undefined) {
                await retargetEnginePersona(manager, binding, binding.taskId, prepared.persona);
              }
              return manager.send(
                binding.taskId,
                sessionId,
                prepared.deliveredText,
                authorize,
                inputId,
                workspaceId,
                prepared.sourceText,
                undefined,
                undefined,
                prepared.context,
              );
            }
            // 模型优先绑定不查档案：合成执行者、显式档位、直接在工作区执行。
            const fields = engineDispatchFields(binding, extraDirs);
            if (fields === undefined) {
              throw new Error('当前会话没有绑定外部执行引擎。');
            }
            const task = await manager.dispatch(
              {
                ownerSessionId: sessionId,
                sessionId,
                workspaceId: binding.workspaceId,
                project: binding.project,
                ...fields,
                ...(prepared.persona === undefined ? {} : { persona: prepared.persona }),
                ...(prepared.context === undefined ? {} : { context: prepared.context }),
                text: prepared.deliveredText,
                ...(inputId === undefined ? {} : { inputId }),
              },
              authorize,
            );
            await bindExternalSession(manager.options.docs, { ...binding, taskId: task.id });
            return task;
          },
        ),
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

function sameSelection(current: ExternalSessionBinding, expected: ExternalSessionBinding): boolean {
  return (
    current.workspaceId === expected.workspaceId &&
    current.agent === expected.agent &&
    current.project === expected.project
  );
}

function submissionAborted(signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true;
}

export function runExternalSubmissionExclusive<T>(
  docs: DocStore,
  userId: string,
  sessionId: string,
  workspaceId: string,
  action: () => Promise<T>,
): Promise<T> {
  const exclusive = docs.runExclusive;
  if (exclusive === undefined) {
    throw new Error('外部会话提交需要互斥存储。');
  }
  return exclusive.call(
    docs,
    `${workspacePrefix({ userId, workspaceId })}/submissions/${scopeKey(sessionId)}.json`,
    action,
  ) as Promise<T>;
}

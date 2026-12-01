import type { DocStore } from '@topos/core';

import { sessionCacheKey, scopeKey, workspacePrefix } from './scope.js';
import type { AgentProfile } from './ports.js';
import { engineDispatchFields, retargetEngineAccess } from './engine/engine-task.js';
import type { ExternalManager } from './task-manager.js';
import type { AuthorizeTask, DispatchExternalTask, ExternalTask } from './task-types.js';
import {
  bindExternalSession,
  readExternalBinding,
  type ExternalSessionBinding,
} from './session-binding.js';

/**
 * 绑定上那段行为指令 + 这一句任务 → 交给外部运行时的那段正文。
 *
 * 与团队成员那条路**逐字同一种拼法**（`plugin-team` 的 `memberInput`）：两处送进的是
 * 同一类进程，正文长成两种样子只会让"它收到的到底是什么"有两个答案。
 */
export function withInstructions(instructions: string | undefined, text: string): string {
  return instructions === undefined || instructions.trim() === ''
    ? text
    : `${instructions}\n\n${text}`;
}

export interface PreparedDirectInput {
  readonly deliveredText: string;
  readonly sourceText: string;
}

/** 首条指令完成绑定后才接受下一条，避免授权期间连续提交创建两个任务。 */
export function createDirectSubmitter(
  manager: ExternalManager,
  profiles: () => Promise<readonly AgentProfile[]>,
) {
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
            if (binding.taskId !== undefined) {
              await retargetEngineAccess(manager, binding, binding.taskId);
              return manager.send(
                binding.taskId,
                sessionId,
                prepared.deliveredText,
                authorize,
                inputId,
                workspaceId,
                prepared.sourceText,
              );
            }
            const task = await manager.dispatch(
              {
                ownerSessionId: sessionId,
                sessionId,
                workspaceId: binding.workspaceId,
                project: binding.project,
                ...(await bindingTaskFields(binding, profiles)),
                /*
                 * **行为指令走正文，和团队成员那条路一字不差**（`plugin-team` 的
                 * `memberInput`）。外部运行时是另一个进程，本仓的系统提示词、专家正文与
                 * 工具面一个字都进不去它的上下文——正文是唯一的通道。
                 *
                 * **只在开任务这一下拼**：后续几句走 `manager.send`，那是同一条外部会话
                 * 的续接，指令已经在它的上下文里。每句都再拼一遍的后果是同一段话被重复
                 * 送进去几十次，而它一个字都不会更有效。
                 */
                text: withInstructions(binding.instructions, prepared.deliveredText),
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

/**
 * 绑定 → 新任务的执行者、档位与目录。模型优先绑定不查档案（合成执行者、显式档位、直接在工作区
 * 执行）；召唤与同伴的绑定照旧按档案，固定基线的修复任务限定在可写档。
 */
async function bindingTaskFields(
  binding: ExternalSessionBinding,
  profiles: () => Promise<readonly AgentProfile[]>,
): Promise<Pick<DispatchExternalTask, 'profile' | 'access' | 'inPlace' | 'startCommit'>> {
  const engine = engineDispatchFields(binding);
  if (engine !== undefined) {
    return engine;
  }
  const profile = (await profiles()).find((item) => item.id === binding.agent && item.enabled);
  if (profile === undefined) {
    throw new Error('会话绑定的 Agent 运行时不存在或已停用。');
  }
  return {
    profile,
    ...(binding.startCommit === undefined
      ? {}
      : {
          startCommit: binding.startCommit,
          access: {
            level: 'workspace-write',
            ...(binding.allowNetwork ? { allowNetwork: true } : {}),
          },
        }),
  };
}

function sameSelection(current: ExternalSessionBinding, expected: ExternalSessionBinding): boolean {
  return (
    current.workspaceId === expected.workspaceId &&
    current.agent === expected.agent &&
    current.project === expected.project &&
    current.startCommit === expected.startCommit &&
    current.allowNetwork === expected.allowNetwork &&
    current.instructions === expected.instructions &&
    current.summoned === expected.summoned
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

import type { DocStore } from '@topos/core';
import type { PluginSessionRef } from '@topos/plugin-node-api';
import { readExternalBinding } from '../../session-binding.js';
import { readExternalConfig } from '../../config.js';
import { externalEngineOf } from '../../engine/engines.js';
import type { ExternalProvider } from '../../ports.js';
import type { ExternalTask } from '../../task-types.js';

/** 会话的执行者：档案名原样显示，提供方即品牌图标种子。 */
export interface SessionExecutor {
  readonly name: string;
  readonly provider: ExternalProvider;
}

/**
 * 会话的执行者**以最近一次实际执行的任务快照为准**（用户裁决 D2）：档案此后被改名、换提供方，
 * 会话头仍与回复段头一致。还没有任何执行事实时，才按绑定档案的当前配置给出下一轮的执行者。
 * 执行归属只读绑定与持久任务，不以标题或可编辑的提及文字作事实。
 */
export async function sessionExecutorOf(
  docs: DocStore,
  userId: string,
  session: PluginSessionRef,
  tasks: () => Promise<readonly ExternalTask[]>,
): Promise<SessionExecutor | undefined> {
  const owned = (await tasks()).filter(
    (task) =>
      executionStarted(task) &&
      task.userId === userId &&
      task.workspaceId === session.workspaceId &&
      task.ownerSessionId === session.sessionId,
  );
  owned.sort((a, b) => b.createdAt - a.createdAt || b.id.localeCompare(a.id));
  const latest = owned[0]?.profile;
  if (latest !== undefined) {
    return { name: latest.name, provider: latest.provider };
  }
  const binding = await readExternalBinding(docs, session.sessionId, { userId, ...session });
  if (binding === undefined) {
    return undefined;
  }
  // 模型优先绑定没有用户档案：执行者就是引擎本身（与之后任务快照里的合成档案同名）。
  const engine =
    binding.engineModel === undefined ? undefined : externalEngineOf(binding.engineModel.engineId);
  if (engine !== undefined) {
    return { name: engine.title, provider: engine.provider };
  }
  const profile = (await readExternalConfig(docs)).profiles.find((one) => one.id === binding.agent);
  return profile === undefined ? undefined : { name: profile.name, provider: profile.provider };
}

/** 授权拒绝也会持久化任务；只有已认领指令或已记录轮次才是执行事实。 */
export function executionStarted(task: ExternalTask): boolean {
  return task.lastInstruction !== undefined || (task.turns?.length ?? 0) > 0;
}

export function createSessionSourceNotifier(userId: string, changed: (() => void) | undefined) {
  const latest = new Map<string, ExternalTask>();
  return (task: ExternalTask) => {
    if (task.userId !== userId || !executionStarted(task)) {
      return;
    }
    const key = `${task.workspaceId}\0${task.ownerSessionId}`;
    const previous = latest.get(key);
    if (
      previous !== undefined &&
      (previous.createdAt > task.createdAt ||
        (previous.createdAt === task.createdAt && previous.id > task.id))
    ) {
      return;
    }
    latest.set(key, task);
    if (
      previous?.profile.provider !== task.profile.provider ||
      previous.profile.name !== task.profile.name
    ) {
      changed?.();
    }
  };
}

import type { DocStore } from '@topos/core';
import type { PluginSessionRef } from '@topos/plugin-node-api';
import { readExternalBinding } from '../../session-binding.js';
import { readExternalConfig } from '../../config.js';
import type { ExternalTask } from '../../task-types.js';

/** 执行归属只读绑定与持久任务，不以标题或可编辑的提及文字作事实。 */
export async function sessionProviderOf(
  docs: DocStore,
  userId: string,
  session: PluginSessionRef,
  tasks: () => Promise<readonly ExternalTask[]>,
): Promise<string | undefined> {
  const binding = await readExternalBinding(docs, session.sessionId, { userId, ...session });
  if (binding !== undefined) {
    const config = await readExternalConfig(docs);
    const provider = config.profiles.find((profile) => profile.id === binding.agent)?.provider;
    if (provider !== undefined) {
      return provider;
    }
  }
  const owned = (await tasks()).filter(
    (task) =>
      executionStarted(task) &&
      task.userId === userId &&
      task.workspaceId === session.workspaceId &&
      task.ownerSessionId === session.sessionId,
  );
  owned.sort((a, b) => b.createdAt - a.createdAt || b.id.localeCompare(a.id));
  return owned[0]?.profile.provider;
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
    if (previous?.profile.provider !== task.profile.provider) {
      changed?.();
    }
  };
}

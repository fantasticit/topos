import type { ExternalManager } from './task-manager.js';
import type { conversationMessaging } from './conversation-messaging.js';

export function handoffController(
  manager: ExternalManager,
  messaging: () => ReturnType<typeof conversationMessaging> | undefined,
) {
  return async (id: string, owner: string, workspaceId: string, paused: boolean) => {
    const updated = await manager.repository.mutateOwned(id, owner, workspaceId, async (task) => {
      manager.assertOwner(task);
      if (task.origin === 'member') {
        throw new Error('团队成员的交接由团队管理。');
      }
      const next = {
        ...task,
        handoffsPaused: paused,
        updatedAt: Date.now(),
        revision: task.revision + 1,
      };
      return manager.repository.save(next, {
        kind: 'state',
        at: next.updatedAt,
        data: next,
      });
    });
    if (!paused) {
      const instructions = new Set(
        (updated.handoffs ?? [])
          .filter((entry) => entry.status === 'pending')
          .map((entry) => entry.instructionId),
      );
      for (const instructionId of instructions) {
        await messaging()?.drain(updated, { id: instructionId }, true);
      }
    }
    return manager.repository.get(id, owner, workspaceId);
  };
}

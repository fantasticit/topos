import { randomUUID } from 'node:crypto';
import type { ExternalTask } from './task-types.js';
import type { ExternalManager } from './task-manager.js';

/** 空闲续作在重新授权之前升级；原文件与旧轮次来源均保持不动。 */
export async function isolateLegacyTask(
  manager: ExternalManager,
  task: ExternalTask,
  active: () => boolean,
): Promise<ExternalTask> {
  const isolate = manager.options.workspace.isolate;
  if (!isolate || task.directory.git || task.directory.isolated || active()) {
    return task;
  }
  return manager.repository.mutate(task.id, async (latest) => {
    manager.assertOwner(latest);
    if (
      latest.directory.git ||
      latest.directory.isolated ||
      latest.current ||
      latest.queue.length ||
      latest.deliveryBlocked ||
      active()
    ) {
      return latest;
    }
    const directory = await isolate(latest.id, latest.directory);
    if (directory.cwd === latest.directory.cwd) {
      return latest;
    }
    const next = { ...latest };
    delete next.providerSessionId;
    delete next.summaryDelivery;
    const generation =
      Math.max(latest.contextDelivery?.generation ?? 0, latest.observation?.generation ?? 0) + 1;
    const at = Date.now();
    return manager.repository.save(
      {
        ...next,
        directory,
        previousDirectory: latest.directory,
        turns:
          latest.turns?.map((turn) => ({
            ...turn,
            directory: turn.directory ?? latest.directory,
          })) ?? [],
        contextDelivery: { generation, delivered: [], throughSeq: 0, invalidated: true },
        observation: {
          version: (latest.observation?.version ?? 0) + 1,
          instructionId: latest.lastInstruction?.id ?? '',
          generation,
          phase: 'rebuilding',
          health: 'unknown',
          lastActivityAt: at,
        },
        continuations: [
          ...(latest.continuations ?? []),
          {
            id: randomUUID(),
            at,
            sourceSessionId: latest.providerSessionId ?? '',
            sourceGeneration: generation - 1,
            completedTurns: latest.turns?.filter((turn) => turn.status === 'completed').length ?? 0,
            coveredThroughSeq: latest.contextDelivery?.throughSeq ?? 0,
            status: 'fallback',
            reason: 'recovery',
            error: '执行目录已切换为本任务独立目录，原文件保留，按已记录内容恢复。',
          },
        ],
        revision: latest.revision + 1,
        updatedAt: at,
      },
      {
        kind: 'state',
        at,
        data: { directoryChanged: true, previousDirectory: latest.directory, directory },
      },
    );
  });
}

export function taskAtInstruction(task: ExternalTask, instructionId: string): ExternalTask {
  const directory =
    task.turns?.find((turn) => turn.id === instructionId)?.directory ??
    task.previousDirectory ??
    task.directory;
  return directory === task.directory ? task : { ...task, directory };
}

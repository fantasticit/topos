import { record } from './providers/shared.js';
import type { ProviderEvent } from './ports.js';
import type { ExternalTask } from './task-types.js';
import type { TaskRepository } from './task-repository.js';

/** 只消费明确压缩事件，不用 token 下降猜测原生记忆变化。 */
export async function invalidateNativeContinuity(
  repository: TaskRepository,
  task: ExternalTask,
  event: ProviderEvent,
) {
  if (event.kind !== 'observation') {
    return task;
  }
  const value = record(event.data);
  const compacted =
    task.profile.provider === 'codex'
      ? value.method === 'thread/compacted' || value.type === 'contextCompaction'
      : task.profile.provider === 'claude' &&
        value.type === 'system' &&
        value.subtype === 'compact_boundary';
  if (!compacted) {
    return task;
  }
  return repository.mutate(task.id, async (latest) => {
    if (latest.status !== 'running' || latest.current?.id !== task.current?.id) {
      return latest;
    }
    const next = { ...latest };
    delete next.summaryDelivery;
    const generation =
      Math.max(latest.contextDelivery?.generation ?? 0, latest.observation?.generation ?? 0) + 1;
    return repository.save(
      {
        ...next,
        revision: latest.revision + 1,
        updatedAt: Date.now(),
        contextDelivery: {
          generation,
          delivered: [],
          throughSeq: 0,
          invalidated: true,
          ...(latest.providerSessionId ? { providerSessionId: latest.providerSessionId } : {}),
        },
        ...(latest.observation
          ? {
              observation: {
                version: latest.observation.version + 1,
                generation,
                instructionId: latest.observation.instructionId,
                phase: 'running',
                health: 'connected',
                lastActivityAt: Date.now(),
              },
            }
          : {}),
      },
      { kind: 'state', at: Date.now() },
    );
  });
}

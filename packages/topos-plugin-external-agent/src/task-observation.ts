import { observeProviderEvent, type ExternalAgentObservation } from './observation.js';
import type { ProviderEvent } from './ports.js';
import type { TaskRepository } from './task-repository.js';
import type { ExternalTask } from './task-types.js';

/** 原始事件先入日志；状态变化立即保存，同阶段活动最多每秒保存一次。 */
export function createTaskObservation(repository: TaskRepository, instructionId: string) {
  let observation: ExternalAgentObservation | undefined;
  let lastSavedAt = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending: Promise<ExternalTask> | undefined;
  let failure: unknown;
  const save = async (task: ExternalTask): Promise<ExternalTask> => {
    clearTimeout(timer);
    timer = undefined;
    await pending;
    if (failure) {
      throw failure;
    }
    const snapshot = observation;
    pending = repository.mutate(task.id, async (latest) => {
      if (
        !snapshot ||
        (latest.observation &&
          (latest.observation.instructionId !== instructionId ||
            snapshot.version <= latest.observation.version ||
            snapshot.generation !== latest.observation.generation))
      ) {
        return latest;
      }
      return repository.save(
        { ...latest, observation: snapshot, revision: latest.revision + 1, updatedAt: Date.now() },
        { kind: 'state', at: Date.now() },
      );
    });
    lastSavedAt = Date.now();
    return pending;
  };
  const observe = async (task: ExternalTask, event: ProviderEvent): Promise<ExternalTask> => {
    if (failure) {
      throw failure;
    }
    const previous =
      observation && observation.version > (task.observation?.version ?? 0)
        ? observation
        : task.observation;
    observation = observeProviderEvent(previous, {
      provider: task.profile.provider,
      instructionId,
      generation: task.observation?.generation ?? 0,
      at: Date.now(),
      event,
    });
    if (
      event.kind !== 'terminal' &&
      observation.phase === previous?.phase &&
      observation.lastActivityAt - lastSavedAt < 1000
    ) {
      timer ??= setTimeout(
        () => {
          timer = undefined;
          void save(task).catch((error: unknown) => {
            failure = error;
          });
        },
        Math.max(1, 1000 - (Date.now() - lastSavedAt)),
      );
      return task;
    }
    return save(task);
  };
  return Object.assign(observe, {
    async dispose(): Promise<void> {
      clearTimeout(timer);
      await pending;
      if (failure) {
        throw failure;
      }
    },
  });
}

import { recordExternalSuccess } from './config.js';
import type { ExternalManager } from './task-manager.js';
import type { ExternalTask, TaskEvent, TaskJournal } from './task-types.js';
import { restoreTurnSummaries } from './turn-history.js';

export interface ExternalPresentationRecoveryPort {
  readonly restoreFooters?: ((task: ExternalTask) => Promise<void>) | undefined;
  readonly restoreVersions: (task: ExternalTask) => Promise<void>;
  readonly restoreFiles: (
    task: ExternalTask,
    records: readonly { event: TaskEvent }[],
  ) => Promise<void>;
}

export async function readExternalHistory(
  journal: Pick<TaskJournal, 'read' | 'readAll'>,
  task: ExternalTask,
): Promise<readonly { seq: number; event: TaskEvent }[]> {
  if (journal.readAll) {
    return journal.readAll(task);
  }
  const records: { seq: number; event: TaskEvent }[] = [];
  let after = 0;
  for (;;) {
    const batch = await journal.read(task, after);
    if (batch.length === 0) {
      return records;
    }
    const last = batch.at(-1)!.seq;
    if (last <= after) {
      throw new Error('外部日志读取游标未前进。');
    }
    records.push(...batch);
    after = last;
  }
}

/** 恢复插件任务索引与展示事实；单条损坏由宿主日志口接收，不阻断后续任务。 */
export async function recoverExternalPresentation(
  manager: ExternalManager,
  presentation: ExternalPresentationRecoveryPort,
  onFailure: (task: ExternalTask, error: unknown) => void = () => undefined,
): Promise<void> {
  await manager.recover();
  for (const task of await manager.repository.list()) {
    try {
      await presentation.restoreFooters?.(task);
      if (!shouldRestore(task)) {
        continue;
      }
      await restoreTask(manager, presentation, task);
    } catch (error) {
      onFailure(task, error);
    }
  }
}

function shouldRestore(task: ExternalTask): boolean {
  return (
    task.delivery === 'conversation' &&
    !['running', 'queued', 'awaiting-authorization'].includes(task.status)
  );
}

async function restoreTask(
  manager: ExternalManager,
  presentation: ExternalPresentationRecoveryPort,
  task: ExternalTask,
): Promise<void> {
  const records = await readExternalHistory(manager.options.journal, task);
  const turns = await restoreTurnSummaries(task, records, manager.options.journal);
  const completed = turns.filter((turn) => turn.status === 'completed' && turn.finishedAt).at(-1);
  if (completed?.finishedAt) {
    await recordExternalSuccess(manager.options.docs, task.profile, completed.finishedAt);
  }
  if (JSON.stringify(turns) !== JSON.stringify(task.turns ?? [])) {
    await manager.repository.patch(task.id, { turns });
  }
  const restored = { ...task, turns };
  await presentation.restoreVersions(restored);
  await presentation.restoreFiles(restored, records);
}

import type { ExternalTask, ExternalTurnSummary, TaskEvent, TaskJournal } from './task-types.js';
import type { ProviderUsage } from './ports.js';
import { record } from './providers/shared.js';
import { codexUsage, subtractUsage } from './providers/usage.js';

/** 从已记录的事实补查询索引，不启动 CLI、不重放指令。 */
export async function restoreTurnSummaries(
  task: ExternalTask,
  records: readonly { event: TaskEvent }[],
  journal: Pick<TaskJournal, 'result'>,
): Promise<ExternalTurnSummary[]> {
  const turns = new Map((task.turns ?? []).map((turn) => [turn.id, turn]));
  const submitted = new Map(
    records.flatMap(({ event }) =>
      event.kind === 'submitted' && event.instructionId && event.text !== undefined
        ? [[event.instructionId, event.text] as const]
        : [],
    ),
  );
  const baseline = new Map<string, ProviderUsage>();
  for (const { event } of records) {
    const id = event.instructionId;
    if (!id) {
      continue;
    }
    if (event.kind === 'input' && event.text !== undefined) {
      turns.set(id, {
        id,
        text:
          submitted.get(id) ??
          turns.get(id)?.text ??
          (turns.size === 0 ? task.task : '该轮次的原始指令未单独记录。'),
        at: turns.get(id)?.at ?? event.at,
        input: turns.get(id)?.input ?? (await journal.result(event.text)),
        status: turns.get(id)?.status ?? 'running',
        ...(turns.get(id)?.usage ? { usage: turns.get(id)!.usage! } : {}),
      });
    }
    const turn = turns.get(id);
    if (!turn) {
      continue;
    }
    const data = record(event.data);
    const observation = record(data.data);
    if (observation.method === 'thread/tokenUsage/updated') {
      const usage = record(record(observation.params).tokenUsage);
      const total = codexUsage(usage.total);
      const last = codexUsage(usage.last);
      if (total && last) {
        if (!baseline.has(id)) {
          baseline.set(id, subtractUsage(total, last));
        }
        turns.set(id, { ...turn, usage: subtractUsage(total, baseline.get(id)!) });
      }
    }
    if (event.kind === 'result') {
      turns.set(id, {
        ...turns.get(id)!,
        status: resultStatus(data.status),
        finishedAt: event.at,
        ...(data.usage ? { usage: data.usage as ProviderUsage } : {}),
      });
    }
  }
  const active = ['running', 'queued', 'awaiting-authorization'].includes(task.status);
  return [...turns.values()].map((turn) =>
    !active && turn.status === 'running' ? { ...turn, status: 'interrupted' as const } : turn,
  );
}

function resultStatus(value: unknown): ExternalTurnSummary['status'] {
  if (value === 'completed' || value === 'cancelled') {
    return value;
  }
  return 'failed';
}

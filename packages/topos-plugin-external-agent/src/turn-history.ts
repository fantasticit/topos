import { ClaudeUsageLedger, preferredUsage } from './providers/claude-usage.js';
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
  const ledgers = new Map<string, ClaudeUsageLedger>();
  const baseline = new Map<string, ProviderUsage>();
  for (const { event } of records) {
    const id = event.instructionId;
    if (!id) {
      continue;
    }
    if (event.kind === 'input' && event.text !== undefined) {
      turns.set(id, {
        ...turns.get(id),
        ...(event.directory ? { directory: event.directory } : {}),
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
    if (task.profile?.provider === 'claude') {
      const ledger = ledgers.get(id) ?? new ClaudeUsageLedger();
      ledger.observe(observation);
      ledgers.set(id, ledger);
    }
    const codex = observedCodexUsage(data, baseline, id);
    if (codex) {
      turns.set(id, { ...turn, usage: codex });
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
  mergeClaudeUsage(turns, ledgers);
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

/** 适配器已定形的本轮累计用量直接采用；历史日志里的原生用量通知照旧换算。 */
function observedCodexUsage(
  provider: Record<string, unknown>,
  baseline: Map<string, ProviderUsage>,
  id: string,
): ProviderUsage | undefined {
  if (provider.kind === 'usage') {
    return provider.usage as ProviderUsage;
  }
  const observation = record(provider.data);
  if (observation.method !== 'thread/tokenUsage/updated') {
    return undefined;
  }
  const usage = record(record(observation.params).tokenUsage);
  const total = codexUsage(usage.total);
  const last = codexUsage(usage.last);
  if (!total || !last) {
    return undefined;
  }
  if (!baseline.has(id)) {
    baseline.set(id, subtractUsage(total, last));
  }
  return subtractUsage(total, baseline.get(id)!);
}

function mergeClaudeUsage(
  turns: Map<string, ExternalTurnSummary>,
  ledgers: Map<string, ClaudeUsageLedger>,
): void {
  for (const [id, ledger] of ledgers) {
    const turn = turns.get(id)!;
    const usage = preferredUsage(turn.usage, ledger.total());
    if (usage) {
      turns.set(id, { ...turn, usage });
    }
  }
}

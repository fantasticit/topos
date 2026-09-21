import { expect, it } from 'vitest';
import { generateSummary, SummaryFailure } from '@/continuation-summary.js';
import { createExternalManager } from '@/task-manager.js';
import type { ProviderAdapter, ProviderTurn } from '@/ports.js';
import { managerFixture } from '@test/manager-fixture.js';

const entry = {
  id: 'summary',
  at: 1,
  sourceSessionId: 'native',
  sourceGeneration: 0,
  completedTurns: 12,
  coveredThroughSeq: 0,
  status: 'summarizing' as const,
  reason: 'periodic' as const,
};
const usage = { inputTokens: 10, outputTokens: 2, cachedInputTokens: 3, cacheWriteInputTokens: 4 };
const summary = (goal: string) =>
  JSON.stringify({
    goal,
    constraints: [],
    completed: [],
    pending: [],
    evidence: [],
    uncertainties: [],
  });

async function summaryFixture(run: ProviderAdapter['run']) {
  const fixture = managerFixture();
  const adapter = { summaryIsolation: 'no-tools' as const, run };
  const manager = createExternalManager({
    ...fixture.options,
    adapters: { codex: adapter, claude: adapter, gemini: adapter, antigravity: adapter },
  });
  const task = await manager.dispatch(fixture.request, async () => true);
  return { fixture, manager, task };
}

it.each(['cancel', 'oversize'] as const)(
  '摘要因 %s 中止时不修复重试，仍记录用量和有界输出',
  async (mode) => {
    const controller = new AbortController();
    const calls: ProviderTurn[] = [];
    const text = mode === 'oversize' ? 'x'.repeat(16385) : summary('待续接');
    const { fixture, manager, task } = await summaryFixture(async (turn) => {
      calls.push(turn);
      await turn.emit({ kind: 'session', sessionId: 'native' });
      await turn.emit({ kind: 'text', text });
      if (mode === 'cancel') {
        controller.abort();
      }
      return { status: 'completed', usage };
    });
    try {
      const failure = await generateSummary(manager, task, entry, controller.signal).catch(
        (error: unknown) => error,
      );
      expect(failure).toBeInstanceOf(SummaryFailure);
      expect((failure as SummaryFailure).usage).toEqual(usage);
      expect(calls).toHaveLength(1);
      expect(calls[0]!.signal.aborted).toBe(true);
      const records = fixture.events.filter((event) => event.kind === 'summary');
      expect(records).toHaveLength(2);
      expect(records[1]!.blob?.locator).toBe(text.slice(0, 16384));
    } finally {
      await manager.dispose();
    }
  },
);

it.each(['completed', 'failed'] as const)(
  '格式修复 %s 时保留首轮用量，失败不发第三次请求',
  async (status) => {
    const calls: ProviderTurn[] = [];
    const { manager, task } = await summaryFixture(async (turn) => {
      calls.push(turn);
      await turn.emit({ kind: 'text', text: summary(calls.length === 1 ? ' ' : '继续任务') });
      return calls.length === 1
        ? { status: 'completed', usage }
        : { status, ...(status === 'failed' ? { error: 'CLI_FAILED', usage } : {}) };
    });
    try {
      const result = await generateSummary(
        manager,
        task,
        entry,
        new AbortController().signal,
      ).catch((error: unknown) => error);
      if (status === 'completed') {
        expect(result).toEqual({ text: summary('继续任务'), usage });
      } else {
        expect(result).toBeInstanceOf(SummaryFailure);
        expect((result as SummaryFailure).usage).toEqual({
          inputTokens: 20,
          outputTokens: 4,
          cachedInputTokens: 6,
          cacheWriteInputTokens: 8,
        });
      }
      expect(calls.map((turn) => turn.purpose)).toEqual(['summary', 'summary-repair']);
    } finally {
      await manager.dispose();
    }
  },
);

import { expect, it, vi } from 'vitest';
import { createAntigravityAdapter } from '@/providers/antigravity.js';
import { readExternalConfig } from '@/config.js';
import { generateSummary, SummaryFailure } from '@/continuation-summary.js';
import { createExternalManager } from '@/task-manager.js';
import type { ProviderTurn } from '@/ports.js';
import { managerFixture } from '@test/manager-fixture.js';

it('Antigravity 没有摘要隔离能力时拒绝摘要请求，不启动无限制进程', async () => {
  const fixture = managerFixture();
  const launch = vi.fn(async () => {
    throw new Error('不得启动进程');
  });
  const adapter = createAntigravityAdapter({ launch, async dispose() {} }, {});
  const manager = createExternalManager({
    ...fixture.options,
    adapters: { ...fixture.options.adapters, antigravity: adapter },
  });
  const profile = (await readExternalConfig(fixture.docs)).profiles.find(
    (item) => item.provider === 'antigravity',
  )!;
  const task = await manager.dispatch({ ...fixture.request, profile }, async () => true);
  try {
    await expect(
      generateSummary(
        manager,
        task,
        {
          id: 'summary',
          at: 1,
          sourceSessionId: 'native',
          sourceGeneration: 0,
          completedTurns: 12,
          coveredThroughSeq: 0,
          status: 'summarizing',
          reason: 'periodic',
        },
        new AbortController().signal,
      ),
    ).rejects.toThrow();
    expect(launch).not.toHaveBeenCalled();
  } finally {
    await manager.dispose();
  }
});

it('格式修复最多一次，失败仍保留两次摘要的用量', async () => {
  const fixture = managerFixture();
  const calls: ProviderTurn[] = [];
  const adapter = {
    summaryIsolation: 'no-tools' as const,
    async run(turn: ProviderTurn) {
      calls.push(turn);
      await turn.emit({ kind: 'text', text: 'invalid json' });
      return {
        status: 'completed' as const,
        usage: { inputTokens: 10, outputTokens: 2, cachedInputTokens: 0, cacheWriteInputTokens: 0 },
      };
    },
  };
  const manager = createExternalManager({
    ...fixture.options,
    adapters: { codex: adapter, claude: adapter, gemini: adapter, antigravity: adapter },
  });
  const task = await manager.dispatch(fixture.request, async () => true);
  try {
    const error = await generateSummary(
      manager,
      task,
      {
        id: 'summary',
        at: 1,
        sourceSessionId: 'native',
        sourceGeneration: 0,
        completedTurns: 12,
        coveredThroughSeq: 0,
        status: 'summarizing',
        reason: 'periodic',
      },
      new AbortController().signal,
    ).catch((failure: unknown) => failure);
    expect(error).toBeInstanceOf(SummaryFailure);
    expect((error as SummaryFailure).usage).toMatchObject({ inputTokens: 20, outputTokens: 4 });
    expect(calls.map((turn) => turn.purpose)).toEqual(['summary', 'summary-repair']);
    expect(calls.every((turn) => turn.bridge === undefined)).toBe(true);
    expect(fixture.events.filter((event) => event.kind === 'summary')).toHaveLength(4);
  } finally {
    await manager.dispose();
  }
});

it('摘要进程输出部分正文后抛错，部分输出与失败事实仍然记录', async () => {
  const fixture = managerFixture();
  const adapter = {
    summaryIsolation: 'no-tools' as const,
    async run(turn: ProviderTurn) {
      await turn.emit({ kind: 'text', text: 'PARTIAL_SUMMARY' });
      throw new Error('CLI_EXIT');
    },
  };
  const manager = createExternalManager({
    ...fixture.options,
    adapters: { codex: adapter, claude: adapter, gemini: adapter, antigravity: adapter },
  });
  const task = await manager.dispatch(fixture.request, async () => true);
  try {
    await expect(
      generateSummary(
        manager,
        task,
        {
          id: 'partial',
          at: 1,
          sourceSessionId: 'native',
          sourceGeneration: 0,
          completedTurns: 12,
          coveredThroughSeq: 0,
          status: 'summarizing',
          reason: 'periodic',
        },
        new AbortController().signal,
      ),
    ).rejects.toThrow();
    const result = fixture.events.filter((event) => event.kind === 'summary').at(-1)!;
    expect(result.blob?.locator).toBe('PARTIAL_SUMMARY');
    expect(result.data).toMatchObject({ operation: 'result', result: { status: 'failed' } });
  } finally {
    await manager.dispose();
  }
});

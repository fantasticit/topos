import type { SessionContext } from '@topos/core';
import { expect, it } from 'vitest';
import { createExternalManager } from '@/task-manager.js';
import { continuationPreparation } from '@/continuation.js';
import { updateContinuationPolicy } from '@/config.js';
import { DEFAULT_CONTINUATION_POLICY } from '@/continuation-policy.js';
import type { ProviderTurn } from '@/ports.js';
import { managerFixture } from '@test/manager-fixture.js';
import { prepareInstruction, acknowledgeInput } from '@/task-input.js';

it('安全边界由原 Agent 只读总结，新轮恢复摘要但不复用旧原生会话', async () => {
  const fixture = managerFixture();
  await updateContinuationPolicy(fixture.docs, { ...DEFAULT_CONTINUATION_POLICY, maxTurns: 1 });
  const received: ProviderTurn[] = [];
  let business = 0;
  const adapter = {
    summaryIsolation: 'no-tools' as const,
    async run(turn: ProviderTurn) {
      received.push(turn);
      if (turn.purpose) {
        expect(turn.bridge).toBeUndefined();
        expect(turn.access?.level).toBe('read-only');
        await turn.emit({
          kind: 'text',
          text: JSON.stringify({
            goal: 'CONTINUATION_GOAL',
            constraints: [],
            completed: ['first'],
            pending: ['second'],
            evidence: [],
            uncertainties: [],
          }),
        });
        return {
          status: 'completed' as const,
          ...(turn.sessionId ? { sessionId: turn.sessionId } : {}),
          usage: {
            inputTokens: 10,
            outputTokens: 20,
            cachedInputTokens: 0,
            cacheWriteInputTokens: 0,
          },
        };
      }
      const sessionId = `native-${++business}`;
      await turn.emit({ kind: 'session', sessionId });
      await turn.emit({ kind: 'text', text: 'RESULT' });
      return { status: 'completed' as const, sessionId };
    },
  };
  const manager = createExternalManager({
    ...fixture.options,
    adapters: { codex: adapter, claude: adapter, gemini: adapter, antigravity: adapter },
    beforeInstruction: (task, instruction, signal) =>
      continuationPreparation(
        manager,
        async () =>
          ({
            log: {
              async records() {
                return [];
              },
            },
          }) as unknown as SessionContext,
      )(task, instruction, signal),
  });
  fixture.connect(manager.executor);
  try {
    const task = await manager.dispatch(fixture.request, async () => true);
    await manager.wait(task.id, 'owner');
    await manager.send(task.id, 'owner', 'SECOND', async () => true);
    const done = await manager.wait(task.id, 'owner');
    expect(received.map((turn) => turn.purpose ?? 'business')).toEqual([
      'business',
      'summary',
      'business',
    ]);
    expect(received[1]!.sessionId).toBe('native-1');
    expect(received[2]!.sessionId).toBeUndefined();
    expect(received[2]!.prompt).toContain('CONTINUATION_GOAL');
    expect(done.turns).toHaveLength(2);
    expect(done.continuations?.[0]).toMatchObject({ status: 'ready', usage: { inputTokens: 10 } });
    expect(done.providerSessionId).toBe('native-2');
  } finally {
    await manager.dispose();
  }
});

it('没有有效摘要的降级恢复包也只向确认恢复的原生会话投递一次', async () => {
  const fixture = managerFixture();
  const manager = createExternalManager(fixture.options);
  const initial = await manager.dispatch(fixture.request, async () => true);
  const instruction = initial.queue[0]!;
  const task = await manager.repository.patch(initial.id, {
    providerSessionId: 'new-native',
    continuations: [
      {
        id: 'fallback',
        at: 1,
        sourceSessionId: 'old-native',
        sourceGeneration: 0,
        completedTurns: 12,
        coveredThroughSeq: 0,
        status: 'fallback',
        reason: 'periodic',
      },
    ],
  });
  try {
    const first = await prepareInstruction(manager, task, instruction, 'fresh');
    expect(first.task.turns?.at(-1)?.summaryId).toBe('fallback');
    const confirmed = await acknowledgeInput(manager, first.task, instruction.id);
    const second = await prepareInstruction(
      manager,
      confirmed,
      { ...instruction, id: 'next' },
      'resumed',
    );
    expect(second.task.turns?.at(-1)?.summaryId).toBeUndefined();
    expect(second.prompt.length).toBeLessThan(first.prompt.length);
  } finally {
    await manager.dispose();
  }
});

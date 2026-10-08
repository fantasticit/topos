import { expect, it } from 'vitest';
import type { SessionContext, SessionEvent } from '@topos/core';
import type { AgentEvent } from '@topos/core/protocol';
import type { ExternalTask } from '@topos/plugin-external-agent';
import { createExternalPresentation } from '@/external-presentation.js';
import { memoryFileLibrary } from './external-file-library-fixture.js';

it('把插件生成的实时帧写入所属会话并发布给 Host 订阅者', async () => {
  const saved: SessionEvent[] = [];
  const emitted: AgentEvent[] = [];
  const owner = {
    log: {
      append: async (events: SessionEvent[]) => {
        saved.push(...events);
      },
      records: async () => saved.map((value) => ({ value })),
    },
  } as unknown as SessionContext;
  const task = {
    id: 'task',
    workspaceId: 'workspace',
    ownerSessionId: 'owner',
    delivery: 'conversation',
    profile: { provider: 'claude', name: 'Claude Code' },
    current: { id: 'turn' },
  } as ExternalTask;
  const presentation = createExternalPresentation({
    openSession: async () => owner,
    emit: (_task, event) => emitted.push(event),
    files: memoryFileLibrary(),
  });

  await presentation.observe(task, {
    kind: 'provider',
    at: 1,
    instructionId: 'turn',
    data: { kind: 'text', text: 'PARTIAL' },
  });

  expect(saved).toContainEqual(
    expect.objectContaining({
      type: 'extension',
      extType: 'topos.external-agent.frame',
      payload: expect.objectContaining({ taskId: 'task', instructionId: 'turn' }),
    }),
  );
  expect(emitted).toContainEqual(
    expect.objectContaining({ payload: expect.objectContaining({ text: 'PARTIAL' }) }),
  );
});

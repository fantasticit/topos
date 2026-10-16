import { afterEach, describe, expect, it } from 'vitest';

import { createNodeMemoryPersistence } from '@/node/persistence.js';

import { makeAgentFixture, type AgentFixture } from '@topos/core/testing';

let fixture: AgentFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

describe('Node 记忆持久层', () => {
  it('从运行上下文推导标准落点并让正式记忆与候选共享同一套持久协调', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const persistence = createNodeMemoryPersistence(fixture.run);

    const record = await persistence.repository.create({
      id: 'workspace-rule',
      scope: 'workspace',
      text: '发布前运行验证',
      source: 'user',
    });
    const proposal = await persistence.proposals.create({
      id: 'candidate-1',
      operation: 'add',
      suggested: { scope: 'workspace', text: '保留结构化错误' },
      reason: '已确认规则',
      source: {
        sessionId: fixture.session.log.sessionId,
        runId: fixture.run.runId,
        fromSeq: 1,
        toSeq: 1,
        promptVersion: 'memory-organizer/1',
      },
    });

    expect(await persistence.repository.list('workspace')).toEqual([record]);
    expect(await persistence.proposals.list()).toEqual([proposal]);
    expect(persistence.coordinator).toBeDefined();
    expect(createNodeMemoryPersistence(fixture.run)).toBe(persistence);
  });
});

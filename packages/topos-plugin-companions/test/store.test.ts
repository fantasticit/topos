import { afterEach, describe, expect, it } from 'vitest';
import { makeAgentFixture, type AgentFixture } from '@topos/core/testing';
import { companionStore } from '@/store.js';
import { createCompanionControl } from '@/control.js';
import type { Companion } from '@/types.js';
import { fixture as createContext } from '@/../test/fixture.js';

let fixture: AgentFixture;
afterEach(async () => fixture?.cleanup());

describe('伙伴记录的真实文档存储', () => {
  it('持久保存到公开DocStore，新仓储对象读回同一身份和主线', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const f = createContext();
    const context = {
      ...f.context,
      runtime: fixture.workspace.process,
      userId: fixture.workspace.userId,
      workspaceId: fixture.workspace.workspaceId,
    };
    const one = (await createCompanionControl().handle(context, 'companions.create', {
      requestId: 'persist',
      name: '核对',
      definitionId: 'role',
    })) as Companion;
    const reopened = companionStore(
      fixture.workspace.process.docs,
      context.userId,
      context.workspaceId,
    );
    expect((await reopened.read()).companions[0]).toMatchObject({
      id: one.id,
      canonicalSessionId: one.canonicalSessionId,
    });
  });
});

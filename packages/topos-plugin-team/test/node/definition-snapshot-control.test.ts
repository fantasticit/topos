import { afterEach, describe, expect, it } from 'vitest';
import { makeAgentFixture, type AgentFixture } from '@topos/core/testing';
import type { PluginControlContext } from '@topos/plugin-node-api';
import { handleAgentControl } from '@/node/agent-control.js';
import { definitionSnapshotControl } from '@/node/definition-snapshot-control.js';

let fixture: AgentFixture;
afterEach(async () => fixture?.cleanup());

describe('角色固定正文公开出口', () => {
  it('包含引用快照，源定义修改后旧快照保持且新摘要改变', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const context = {
      home: fixture.home,
      userId: fixture.workspace.userId,
      workspaceId: fixture.workspace.workspaceId,
      workspace: { contextOf: async () => fixture.workspace },
    } as unknown as PluginControlContext;
    const profile = {
      id: 'review',
      expert: 'review',
      displayName: '核对',
      description: '逐项核对',
      instructions: '原始规则',
      tools: ['Read'],
      runtime: { kind: 'topos' },
    };
    await handleAgentControl(context, 'team.agents.save', { profile });
    const control = definitionSnapshotControl(
      async (_workspace, _id, body) => `${body}\n固定来源正文`,
    );
    const first = (await control.handle(context, 'team.definitions.snapshot', {
      definitionId: 'review',
    })) as { hash: string; persona: { body: string; source: string } };
    await handleAgentControl(context, 'team.agents.save', {
      profile: { ...profile, instructions: '新规则' },
    });
    const second = (await control.handle(context, 'team.definitions.snapshot', {
      definitionId: 'review',
    })) as typeof first;
    expect(first.hash).not.toBe(second.hash);
    expect(first.persona.body).toBe('原始规则\n固定来源正文');
    expect(first.persona.source).not.toContain(fixture.home);
    await handleAgentControl(context, 'team.agents.remove', { id: 'review' });
    expect(first.persona.body).toBe('原始规则\n固定来源正文');
  });
});

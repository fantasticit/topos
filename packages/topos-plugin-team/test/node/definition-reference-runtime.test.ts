import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeAgentFixture, type AgentFixture } from '@topos/core/testing';
import type { PluginControlContext, PluginPeerAccess } from '@topos/plugin-node-api';
import { handleAgentControl } from '@/node/agent-control.js';
import { handleDefinitionReferenceControl } from '@/node/definition-reference-control.js';
import { createDefinitionReferenceRuntime } from '@/node/definition-reference-runtime.js';
import { parseReference, writeDefinitionReferences } from '@/node/definition-reference-store.js';
import { teamSummonProvider } from '@/node/summon-catalog.js';

let fixture: AgentFixture;
afterEach(async () => fixture?.cleanup());

describe('固定引用的真实人格消费入口', () => {
  it('召唤只消费保存的固定快照，来源缺席不调用 peer，不影响原定义', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const workspace = fixture.workspace;
    const context = {
      home: fixture.home,
      userId: workspace.userId,
      workspaceId: workspace.workspaceId,
      workspace: { contextOf: async () => workspace },
    } as unknown as PluginControlContext;
    await handleAgentControl(context, 'team.agents.save', {
      profile: {
        id: 'review',
        expert: 'review',
        displayName: '审阅',
        description: '核对',
        instructions: 'original',
        tools: ['Read'],
        runtime: { kind: 'topos' },
      },
    });
    const digest = 'a'.repeat(64);
    await handleDefinitionReferenceControl(context, 'team.references.add', {
      definitionId: 'review',
      expectedRevision: 0,
      reference: {
        providerId: '@topos/plugin-skill',
        sourceId: 'catalog',
        entryId: 'entry',
        digest,
        scope: 'user',
        version: null,
        displayName: '指引',
        snapshot: { digest, body: 'fixed-body' },
      },
    });
    const runtime = createDefinitionReferenceRuntime();
    const provider = teamSummonProvider(runtime.instructions);
    await expect(provider.resolve({ workspace }, 'review')).rejects.toThrow();
    const call = vi.fn().mockResolvedValue({ digest, body: 'fixed-body' });
    const resource = await runtime.background.start({
      home: fixture.home,
      userId: workspace.userId,
      peers: { call } as PluginPeerAccess,
    });
    try {
      const result = await provider.resolve({ workspace }, 'review');
      expect(result?.persona?.body).toContain('fixed-body');
      expect(call).not.toHaveBeenCalled();
      call.mockRejectedValue(new Error('来源已停用'));
      expect((await provider.resolve({ workspace }, 'review'))?.persona?.body).toContain(
        'fixed-body',
      );
    } finally {
      await resource.close();
    }
    await expect(provider.resolve({ workspace }, 'review')).rejects.toThrow();
    expect(await handleAgentControl(context, 'team.agents.list', {})).toMatchObject({
      profiles: [{ instructions: 'original' }],
    });
    const saved = (await handleAgentControl(context, 'team.agents.list', {})) as {
      profiles: Record<string, unknown>[];
    };
    await handleAgentControl(context, 'team.agents.save', {
      profile: {
        ...saved.profiles[0],
        runtime: { kind: 'local-cli', provider: 'claude', command: '/opt/bin/claude' },
        writable: false,
      },
    });
    expect((await provider.resolve({ workspace }, 'review'))?.unrouted).toBeDefined();
  });
  it('旧记录缺少快照时明确拒绝，不能静默丢弃引用', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const runtime = createDefinitionReferenceRuntime();
    const resource = await runtime.background.start({
      home: fixture.home,
      userId: fixture.workspace.userId,
    });
    try {
      await writeDefinitionReferences(fixture.workspace, {
        version: 1,
        definitionId: 'legacy',
        revision: 1,
        references: [
          parseReference(
            {
              providerId: '@topos/plugin-skill',
              sourceId: 'catalog',
              digest: 'a'.repeat(64),
              version: null,
              scope: 'user',
              displayName: '指引',
            },
            fixture.workspace.workspaceId,
          ),
        ],
      });
      await expect(runtime.instructions(fixture.workspace, 'legacy', 'original')).rejects.toThrow();
    } finally {
      await resource.close();
    }
  });
});

it('引用服务自检按用户隔离，并随服务关闭恢复不可用', async () => {
  const runtime = createDefinitionReferenceRuntime();
  const context = { runtime: {} as never, userId: 'u1', workspaceId: 'w1' };
  const probe = (
    runtime.diagnostic as unknown as {
      probe(value: typeof context): { status: string };
    }
  ).probe;
  expect(probe(context).status).toBe('warning');
  const resource = await runtime.background.start({ home: '/tmp', userId: 'u1' });
  expect(probe(context).status).toBe('ok');
  expect(probe({ ...context, userId: 'u2' }).status).toBe('warning');
  await resource.close();
  expect(probe(context).status).toBe('warning');
});

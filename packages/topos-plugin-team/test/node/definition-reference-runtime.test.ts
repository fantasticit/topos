import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeAgentFixture, type AgentFixture } from '@topos/core/testing';
import type { PluginControlContext, PluginPeerAccess } from '@topos/plugin-node-api';
import { handleAgentControl } from '@/node/agent-control.js';
import { handleDefinitionReferenceControl } from '@/node/definition-reference-control.js';
import { createDefinitionReferenceRuntime } from '@/node/definition-reference-runtime.js';
import { teamSummonProvider } from '@/node/summon-catalog.js';

let fixture: AgentFixture;
afterEach(async () => fixture?.cleanup());

describe('固定引用的真实人格消费入口', () => {
  it('召唤解析固定摘要，缺来源或摘要变化拒绝，不影响原定义', async () => {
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
      expect(call).toHaveBeenCalledWith(
        '@topos/plugin-skill',
        'skill.reference.resolve',
        { sourceId: 'catalog', entryId: 'entry', digest },
        expect.anything(),
      );
      call.mockResolvedValue({ digest: 'b'.repeat(64), body: 'latest-body' });
      await expect(provider.resolve({ workspace }, 'review')).rejects.toThrow();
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
});

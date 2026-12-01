import { describe, expect, it } from 'vitest';

import type { DocKey, DocStore } from '@topos/core';
import type { PluginControlContext } from '@topos/plugin-node-api';

import { externalAgentControl } from '@/control.js';
import { bindExternalSession } from '@/session-binding.js';

function memoryDocs(): DocStore {
  const values = new Map<string, string>();
  return {
    read: async (key) => values.get(key as string) ?? null,
    write: async (key, contents) => void values.set(key as string, contents),
    exists: async (key) => values.has(key as string),
    delete: async (key) => values.delete(key as string),
    list: async () => [...values.keys()] as DocKey[],
    runExclusive: async (_key, task) => task(),
  };
}

function contextOf(
  docs: DocStore,
  scope: { readonly userId?: string; readonly workspaceId?: string } = {},
): PluginControlContext {
  return {
    home: '/tmp/topos-external-agent-control-test',
    runtime: { docs } as NonNullable<PluginControlContext['runtime']>,
    ...scope,
  };
}

describe('外部 Agent 插件配置控制面', () => {
  it('五个方法共用 owner 配置 API 与同一份 DocStore', async () => {
    const context = contextOf(memoryDocs());
    const profile = {
      id: 'fixture',
      name: 'Fixture',
      provider: 'codex',
      command: 'fixture',
      enabled: true,
    };

    await externalAgentControl.handle(context, 'external-agent.upsert', { profile });
    await externalAgentControl.handle(context, 'external-agent.context-policy', {
      policy: { enabled: true, warnRatio: 0.7, rotateRatio: 0.85, maxTurns: 3 },
    });
    await externalAgentControl.handle(context, 'external-agent.incremental-context', {
      enabled: false,
    });
    await expect(externalAgentControl.handle(context, 'external-agent.list', {})).resolves.toEqual(
      expect.objectContaining({
        profiles: expect.arrayContaining([profile]),
        continuation: { enabled: true, warnRatio: 0.7, rotateRatio: 0.85, maxTurns: 3 },
        incrementalContext: false,
      }),
    );
    await externalAgentControl.handle(context, 'external-agent.remove', { id: profile.id });
    const listed = (await externalAgentControl.handle(context, 'external-agent.list', {})) as {
      readonly profiles: readonly { readonly id: string }[];
    };
    expect(listed.profiles.some((item) => item.id === profile.id)).toBe(false);
  });

  it('档案列表（同伴插件经 peers 挑执行者）只列已启用的档案：名字、产品种子，明确不可用的写在说明里', async () => {
    const context = contextOf(memoryDocs());
    await externalAgentControl.handle(context, 'external-agent.upsert', {
      profile: { id: 'off', name: 'Off', provider: 'codex', command: 'off', enabled: false },
    });
    const listed = (await externalAgentControl.handle(context, 'external-agent.mentions.list', {
      workspaceId: 'w1',
      query: '',
      limit: 50,
    })) as { readonly items: readonly { id: string; label: string; product?: string }[] };
    expect(listed.items.some((item) => item.id === 'off')).toBe(false);
    expect(listed.items.find((item) => item.id === 'codex')).toEqual(
      expect.objectContaining({ label: 'Codex', product: 'codex' }),
    );
  });

  it('宿主未提供 runtime 时 fail-closed', async () => {
    await expect(
      externalAgentControl.handle({ home: '/tmp' }, 'external-agent.list', {}),
    ).rejects.toThrow('插件配置存储');
  });

  it('按显式用户、工作区与会话读取绑定，未绑定时显式返回 null', async () => {
    const docs = memoryDocs();
    const context = contextOf(docs, { userId: 'tenant-42', workspaceId: 'workspace-a' });
    await bindExternalSession(docs, {
      engine: 'external',
      userId: 'tenant-42',
      workspaceId: 'workspace-a',
      sessionId: 'shared',
      agent: 'codex',
      project: '/workspace-a',
    });
    await bindExternalSession(docs, {
      engine: 'external',
      userId: 'tenant-42',
      workspaceId: 'workspace-b',
      sessionId: 'shared',
      agent: 'claude',
      project: '/workspace-b',
    });

    await expect(
      externalAgentControl.handle(context, 'external-agent.binding', {
        workspaceId: 'workspace-a',
        sessionId: 'shared',
      }),
    ).resolves.toMatchObject({ agent: 'codex', workspaceId: 'workspace-a' });
    await expect(
      externalAgentControl.handle(context, 'external-agent.binding', {
        sessionId: 'shared',
      }),
    ).resolves.toMatchObject({ agent: 'codex', workspaceId: 'workspace-a' });
    await expect(
      externalAgentControl.handle(context, 'external-agent.binding', {
        workspaceId: 'workspace-b',
        sessionId: 'shared',
      }),
    ).resolves.toMatchObject({ agent: 'claude', workspaceId: 'workspace-b' });
    await expect(
      externalAgentControl.handle(context, 'external-agent.binding', {
        workspaceId: 'workspace-a',
        sessionId: 'missing',
      }),
    ).resolves.toBeNull();
    await expect(
      externalAgentControl.handle(context, 'external-agent.binding', {
        workspaceId: 'workspace-a',
      }),
    ).rejects.toThrow();
    await expect(
      externalAgentControl.handle(
        contextOf(docs, { workspaceId: 'workspace-a' }),
        'external-agent.binding',
        { sessionId: 'shared' },
      ),
    ).rejects.toThrow('用户作用域');
    await expect(
      externalAgentControl.handle(
        contextOf(docs, { userId: 'tenant-42' }),
        'external-agent.binding',
        {},
      ),
    ).rejects.toThrow();
  });

  it('拒绝缺失或非法配置参数且不污染已保存策略', async () => {
    const context = contextOf(memoryDocs());
    const policy = { enabled: false, warnRatio: 0.6, rotateRatio: 0.8, maxTurns: 8 };
    await externalAgentControl.handle(context, 'external-agent.context-policy', { policy });

    await expect(
      externalAgentControl.handle(context, 'external-agent.incremental-context', {}),
    ).rejects.toThrow();
    await expect(
      externalAgentControl.handle(context, 'external-agent.context-policy', {}),
    ).rejects.toThrow();
    await expect(
      externalAgentControl.handle(context, 'external-agent.context-policy', {
        policy: { ...policy, rotateRatio: 0.5 },
      }),
    ).rejects.toThrow();
    await expect(
      externalAgentControl.handle(context, 'external-agent.remove', {}),
    ).rejects.toThrow();
    await expect(externalAgentControl.handle(context, 'external-agent.list', {})).resolves.toEqual(
      expect.objectContaining({ continuation: policy }),
    );
  });
});

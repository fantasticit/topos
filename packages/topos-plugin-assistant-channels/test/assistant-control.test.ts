import type { PluginControlContext } from '@topos/plugin-node-api';
import { describe, expect, it, vi } from 'vitest';

import { assistantControl } from '@/assistant-control.js';
import { assistantStore } from '@/assistant-store.js';
import { createConnectorStore } from '@/store.js';

function setup(): {
  readonly context: PluginControlContext;
  readonly docs: {
    read(key: string): Promise<string | null>;
    write(key: string, value: string): Promise<void>;
  };
  readonly create: ReturnType<typeof vi.fn>;
  readonly phases: Map<string, 'idle' | 'running' | 'queued' | 'needs-input' | 'error'>;
  readonly requireModel: ReturnType<typeof vi.fn>;
} {
  const values = new Map<string, string>();
  const docs = {
    read: async (key: string) => values.get(key) ?? null,
    write: async (key: string, value: string) => {
      values.set(key, value);
    },
  };
  const sessions: { sessionId: string; workspaceId: string }[] = [];
  const phases = new Map<string, 'idle' | 'running' | 'queued' | 'needs-input' | 'error'>();
  const requireModel = vi.fn(async () => undefined);
  const create = vi.fn(async (sessionId: string, workspaceId: string) => {
    sessions.push({ sessionId, workspaceId });
  });
  return {
    docs,
    create,
    phases,
    requireModel,
    context: {
      home: '/tmp/topos-assistant-control',
      runtime: { docs } as never,
      userId: 'local',
      workspace: {
        list: async () => [{ id: 'w1', name: '工作区' }],
        rootOf: async () => '/tmp/topos-assistant-control/w1',
        contextOf: async () => ({ workspaceId: 'w1' }) as never,
        deleteFile: async () => undefined,
        renameFile: async () => '',
      },
      sessions: {
        list: async (workspaceId) => sessions.filter((one) => one.workspaceId === workspaceId),
        create,
        phase: (sessionId) => phases.get(sessionId),
      },
      models: { require: requireModel },
    },
  };
}

describe('默认助理控制贡献', () => {
  it('并发打开只创建一份助理档案和一条持久会话', async () => {
    const { context, docs, create } = setup();

    const [first, second] = await Promise.all([
      assistantControl.handle(context, 'assistant.local', { workspaceId: 'w1' }),
      assistantControl.handle(context, 'assistant.local', { workspaceId: 'w1' }),
    ]);

    expect(second).toEqual(first);
    expect(await assistantStore(docs, 'local').list()).toHaveLength(1);
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('存在已选择助理时复用选择，不创建默认档案', async () => {
    const { context, docs, create } = setup();
    const store = assistantStore(docs, 'local');
    const selected = await store.save({
      id: 'selected',
      name: '已选择助理',
      workspaceId: 'w1',
      enabled: true,
      sandboxMode: 'read-only',
    });
    await store.select(selected.id);

    await expect(
      assistantControl.handle(context, 'assistant.local', { workspaceId: 'w1' }),
    ).resolves.toEqual(selected);
    expect(await store.list()).toEqual([selected]);
    expect(create).toHaveBeenCalledWith(selected.sessionId, 'w1');
  });

  it('打开助理时复用持久会话并记住选择', async () => {
    const { context, docs, create } = setup();
    const store = assistantStore(docs, 'local');
    const profile = await store.save({
      id: 'opened',
      name: '待打开助理',
      workspaceId: 'w1',
      enabled: true,
      sandboxMode: 'read-only',
    });

    await expect(
      assistantControl.handle(context, 'assistant.open', { id: profile.id }),
    ).resolves.toEqual(profile);
    await expect(
      assistantControl.handle(context, 'assistant.open', { id: profile.id }),
    ).resolves.toEqual(profile);

    expect(create).toHaveBeenCalledTimes(1);
    expect(await store.active()).toBe(profile.id);
  });

  it('列举时迁移旧通道档案并附带可见工作区', async () => {
    const { context, docs } = setup();
    await createConnectorStore(docs, 'local').update((state) => {
      state.connections.push({
        id: 'legacy',
        name: '旧通道',
        provider: 'fixture',
        revision: 1,
        workspaceId: 'w1',
        sandboxMode: 'read-only',
        receive: true,
        send: true,
        health: 'ready',
        allowedSenders: ['member'],
        allowedGroups: [],
      });
    });

    await expect(assistantControl.handle(context, 'assistant.list', {})).resolves.toMatchObject({
      assistants: [{ name: '旧通道', workspaceId: 'w1' }],
      workspaces: [{ id: 'w1', name: '工作区' }],
    });
  });

  it('有关联通道时拒绝删除，解除关联后按版本删除', async () => {
    const { context, docs } = setup();
    const store = assistantStore(docs, 'local');
    const profile = await store.save({
      id: 'owned',
      name: '有关联助理',
      workspaceId: 'w1',
      enabled: true,
      sandboxMode: 'read-only',
    });
    const channels = createConnectorStore(docs, 'local');
    await channels.update((state) => {
      state.connections.push({
        id: 'channel',
        assistantId: profile.id,
        name: '通道',
        provider: 'fixture',
        revision: 1,
        workspaceId: 'w1',
        sandboxMode: 'read-only',
        receive: true,
        send: true,
        health: 'ready',
        allowedSenders: ['member'],
        allowedGroups: [],
      });
    });

    await expect(
      assistantControl.handle(context, 'assistant.remove', {
        id: profile.id,
        revision: profile.revision,
      }),
    ).rejects.toThrow('仍有关联');
    await channels.update((state) => {
      state.connections = [];
    });
    await expect(
      assistantControl.handle(context, 'assistant.remove', {
        id: profile.id,
        revision: profile.revision,
      }),
    ).resolves.toEqual({ removed: true });
    expect(await store.list()).toEqual([]);
  });

  it('保存助理时校验模型，并在活动会话存在时拒绝更换工作区', async () => {
    const { context, docs, phases, requireModel } = setup();
    const first = (await assistantControl.handle(context, 'assistant.save', {
      id: 'saved',
      name: '已保存助理',
      workspaceId: 'w1',
      modelProfileId: 'model-1',
      enabled: true,
      sandboxMode: 'read-only',
    })) as { sessionId: string; revision: number };
    expect(requireModel).toHaveBeenCalledWith('model-1');

    phases.set(first.sessionId, 'needs-input');
    await expect(
      assistantControl.handle(context, 'assistant.save', {
        id: 'saved',
        revision: first.revision,
        name: '已保存助理',
        workspaceId: 'w2',
        enabled: true,
        sandboxMode: 'read-only',
      }),
    ).rejects.toThrow('仍有运行中或等待回复的任务');
    expect((await assistantStore(docs, 'local').list())[0]?.workspaceId).toBe('w1');
  });
});

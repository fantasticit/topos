import type { PluginControlContext } from '@topos/plugin-node-api';
import { describe, expect, it, vi } from 'vitest';

import { assistantControl } from '@/assistant-control.js';
import { assistantStore } from '@/assistant-store.js';

function setup(): {
  readonly context: PluginControlContext;
  readonly docs: {
    read(key: string): Promise<string | null>;
    write(key: string, value: string): Promise<void>;
  };
  readonly create: ReturnType<typeof vi.fn>;
} {
  const values = new Map<string, string>();
  const docs = {
    read: async (key: string) => values.get(key) ?? null,
    write: async (key: string, value: string) => {
      values.set(key, value);
    },
  };
  const sessions: { sessionId: string; workspaceId: string }[] = [];
  const create = vi.fn(async (sessionId: string, workspaceId: string) => {
    sessions.push({ sessionId, workspaceId });
  });
  return {
    docs,
    create,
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
      },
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
});

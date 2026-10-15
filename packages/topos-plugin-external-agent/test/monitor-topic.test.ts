import type { PluginControlContext, PluginDataScopeHandle } from '@topos/plugin-node-api';
import { describe, expect, it, vi } from 'vitest';

import { createExternalMonitor } from '@/monitor.js';
import { createExternalMonitorTopic } from '@/monitor-topic.js';

function scope(active = true): PluginDataScopeHandle {
  return {
    assertActive() {
      if (!active) {
        throw new Error('closed');
      }
      return { plugin: { id: '@topos/plugin-external-agent', version: '0.0.1', generation: 7 } };
    },
  } as PluginDataScopeHandle;
}

describe('外部 Agent 监控主题', () => {
  it('把监控变化变成可续接的 owner 主题事件', async () => {
    const monitor = createExternalMonitor('epoch-a', async () => []);
    const runtime = { subscribeMonitor: monitor.subscribe };
    const topic = createExternalMonitorTopic(() => runtime);
    const controller = new AbortController();
    const stream = await topic.subscribe({ userScope: scope() } as PluginControlContext, {
      signal: controller.signal,
    });
    const first = stream[Symbol.asyncIterator]().next();

    monitor.record({
      id: 'task-1',
      workspaceId: 'workspace-a',
      ownerSessionId: 'session-a',
      profile: { id: 'codex', name: 'Codex', command: 'codex', args: [] },
      task: '检查边界',
      status: 'running',
      revision: 1,
      createdAt: 1,
      updatedAt: 2,
      queue: [],
      turns: [],
    } as never);

    await expect(first).resolves.toEqual({
      done: false,
      value: {
        cursor: 'epoch-a:1',
        payload: { epoch: 'epoch-a', workspaceId: 'workspace-a', version: 1 },
      },
    });
    controller.abort();
  });

  it('按 cursor 补发订阅空窗里的变化，且关闭后不再积压等待者', async () => {
    const monitor = createExternalMonitor('epoch-a', async () => []);
    monitor.record({
      id: 'task-1',
      workspaceId: 'workspace-a',
      ownerSessionId: 'session-a',
      profile: { id: 'codex', name: 'Codex', command: 'codex', args: [] },
      task: '检查边界',
      status: 'running',
      revision: 1,
      createdAt: 1,
      updatedAt: 2,
      queue: [],
      turns: [],
    } as never);
    const runtime = { subscribeMonitor: monitor.subscribe };
    const topic = createExternalMonitorTopic(() => runtime);
    const controller = new AbortController();
    const stream = await topic.subscribe({ userScope: scope() } as PluginControlContext, {
      cursor: 'epoch-a:0',
      signal: controller.signal,
    });
    const iterator = stream[Symbol.asyncIterator]();

    await expect(iterator.next()).resolves.toMatchObject({
      value: { cursor: 'epoch-a:1' },
      done: false,
    });
    controller.abort();
    await expect(iterator.next()).resolves.toEqual({ done: true, value: undefined });
  });

  it('拒绝别的 epoch 与缺失作用域', async () => {
    const monitor = createExternalMonitor('epoch-a', async () => []);
    const first = { subscribeMonitor: monitor.subscribe };
    const runtimeForScope = vi.fn(() => first);
    const topic = createExternalMonitorTopic(runtimeForScope);
    await expect(
      topic.subscribe({} as PluginControlContext, { signal: new AbortController().signal }),
    ).rejects.toThrow('用户作用域');
    await expect(
      topic.subscribe({ userScope: scope() } as PluginControlContext, {
        cursor: 'epoch-b:2',
        signal: new AbortController().signal,
      }),
    ).rejects.toThrow('游标');
  });

  it('等待事件期间 runtime 换代时不把旧代事件交给客户端', async () => {
    const monitor = createExternalMonitor('epoch-a', async () => []);
    const runtime = { subscribeMonitor: monitor.subscribe };
    let current: typeof runtime | undefined = runtime;
    const topic = createExternalMonitorTopic(() => current);
    const stream = await topic.subscribe({ userScope: scope() } as PluginControlContext, {
      signal: new AbortController().signal,
    });
    const next = stream[Symbol.asyncIterator]().next();
    current = undefined;
    monitor.record({
      id: 'task-1',
      workspaceId: 'workspace-a',
      ownerSessionId: 'session-a',
      profile: { id: 'codex', name: 'Codex', command: 'codex', args: [] },
      task: '检查边界',
      status: 'running',
      revision: 1,
      createdAt: 1,
      updatedAt: 2,
      queue: [],
      turns: [],
    } as never);

    await expect(next).rejects.toThrow('换代');
  });
});

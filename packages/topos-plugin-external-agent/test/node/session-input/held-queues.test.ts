/**
 * 激活后为本插件占着的会话**各报一份队列快照**（`held-queues.ts`）：空队列也报，因为「没有排队」
 * 本身就是要交给界面的那个事实；召唤来的绑定不在此列；一条报不出不拖累别的会话。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { DocStore } from '@topos/core';
import type { PluginSessionControl } from '@topos/plugin-node-api';

import { workspacePrefix } from '@/scope.js';
import { bindExternalSession } from '@/session-binding.js';
import type { ExternalTask } from '@/task-types.js';
import { publishHeldQueues } from '@/node/session-input/held-queues.js';

import { ownerSessionFixture } from '@test/node/owner-session-fixture.js';

let cleanup: (() => Promise<void>) | undefined;
afterEach(async () => {
  await cleanup?.();
  cleanup = undefined;
});

async function docsFixture(): Promise<DocStore> {
  const fixture = await ownerSessionFixture('held-queues');
  cleanup = fixture.close;
  return fixture.owner.workspace.process.docs;
}

async function bind(docs: DocStore, sessionId: string, extra: Record<string, unknown> = {}) {
  await bindExternalSession(docs, {
    engine: 'external',
    userId: 'local',
    workspaceId: 'workspace',
    sessionId,
    agent: 'codex',
    project: '/project',
    ...extra,
  });
}

function controlOf(fail: ReadonlySet<string> = new Set()) {
  const published: [string, unknown][] = [];
  const control = {
    publishQueue: vi.fn((ref: { sessionId: string }, items: unknown) => {
      if (fail.has(ref.sessionId)) {
        throw Object.assign(new Error('归属是别的插件'), { code: 'PLUGIN_SESSION_NOT_OWNED' });
      }
      published.push([ref.sessionId, items]);
    }),
  } as unknown as PluginSessionControl;
  return { control, published };
}

function taskOf(overrides: Partial<ExternalTask> = {}): ExternalTask {
  return { id: 't', status: 'running', queue: [], ...overrides } as unknown as ExternalTask;
}

describe('publishHeldQueues', () => {
  it('按绑定上那条任务的排队逐条报，排队项优先报用户原文；没有任务也报一份空队列', async () => {
    const docs = await docsFixture();
    await bind(docs, 'with-task', { taskId: 'task-1' });
    await bind(docs, 'no-task');
    const { control, published } = controlOf();
    const task = vi.fn(async () =>
      taskOf({
        queue: [
          { id: 'q1', text: '交付文本', sourceText: '用户原文', at: 1 },
          { id: 'q2', text: '只有交付文本', at: 2 },
        ],
      } as unknown as Partial<ExternalTask>),
    );

    await publishHeldQueues({ userId: 'local', docs, control, task });

    expect(task).toHaveBeenCalledWith('task-1', 'with-task', 'workspace');
    expect(Object.fromEntries(published)).toEqual({
      'with-task': [
        { id: 'q1', text: '用户原文', at: 1 },
        { id: 'q2', text: '只有交付文本', at: 2 },
      ],
      'no-task': [],
    });
  });

  it('待授权、或任务记录读不出时照实报「没有排队」', async () => {
    const docs = await docsFixture();
    await bind(docs, 'awaiting', { taskId: 'awaiting' });
    await bind(docs, 'broken', { taskId: 'broken' });
    const { control, published } = controlOf();

    await publishHeldQueues({
      userId: 'local',
      docs,
      control,
      task: async (taskId) => {
        if (taskId === 'broken') {
          throw new Error('读不出');
        }
        return taskOf({
          status: 'awaiting-authorization',
          queue: [{ id: 'q', text: 'x', at: 1 }],
        } as unknown as Partial<ExternalTask>);
      },
    });

    expect(Object.fromEntries(published)).toEqual({ awaiting: [], broken: [] });
  });

  it('召唤来的绑定、坏掉的记录与不是绑定的文档都跳过；一条报不出不拖累别的', async () => {
    const docs = await docsFixture();
    await bind(docs, 'summoned', { summoned: 'reviewer' });
    await bind(docs, 'refused');
    await bind(docs, 'kept');
    const prefix = workspacePrefix({ userId: 'local', workspaceId: 'workspace' });
    await docs.write(`${prefix}/sessions/corrupt.json`, '{ not json');
    await docs.write(`${prefix}/sessions/shape.json`, JSON.stringify({ sessionId: 1 }));
    await docs.write(`${prefix}/other/note.json`, JSON.stringify({ sessionId: 'x' }));
    const { control, published } = controlOf(new Set(['refused']));

    await publishHeldQueues({ userId: 'local', docs, control, task: async () => taskOf() });

    expect(published.map(([sessionId]) => sessionId)).toEqual(['kept']);
  });
});

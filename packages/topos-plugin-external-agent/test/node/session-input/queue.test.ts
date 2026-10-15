/**
 * 固定引擎会话的待发队列在外部任务自己的账本上（`queue.ts`）：平台转来的 `session.queue.*`
 * 按绑定上的任务改；改写那一句时**重新准备交付文本**并同时留下用户原文；没有绑定任务即「找不到」。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { PluginSessionQueueContext } from '@topos/plugin-node-api';

import { bindExternalSession } from '@/session-binding.js';
import type { ExternalHostFacade } from '@/node/host-runtime.js';
import type { ExternalSessionInputContext } from '@/node/session-input/context.js';
import { actOnExternalQueue } from '@/node/session-input/queue.js';

import { ownerSessionFixture } from '@test/node/owner-session-fixture.js';

const SESSION = { sessionId: 'parent', workspaceId: 'workspace' };
const QUEUE_CONTEXT = {
  transformInput: async (text: string) => `${text}（已转换）`,
} as unknown as PluginSessionQueueContext;

let cleanup: (() => Promise<void>) | undefined;
afterEach(async () => {
  await cleanup?.();
  cleanup = undefined;
});

async function setup(taskId?: string) {
  const fixture = await ownerSessionFixture('external-queue');
  cleanup = fixture.close;
  const docs = fixture.owner.workspace.process.docs;
  await bindExternalSession(docs, {
    engine: 'external',
    userId: 'local',
    workspaceId: 'workspace',
    sessionId: 'parent',
    agent: 'codex',
    project: fixture.root,
    ...(taskId === undefined ? {} : { taskId }),
  });
  const changeQueue = vi.fn(async () => ({ ok: true }));
  const runtime = {
    ready: Promise.resolve(),
    openSession: vi.fn(async () => fixture.owner),
    changeQueue,
  } as unknown as ExternalHostFacade;
  const host = {
    userId: 'local',
    docs,
    files: undefined,
    runtime: () => runtime,
  } as unknown as ExternalSessionInputContext;
  return { host, changeQueue, runtime };
}

describe('actOnExternalQueue', () => {
  it('绑定上没有任务时回「找不到」，不碰任何账本', async () => {
    const { host, changeQueue } = await setup();

    await expect(
      actOnExternalQueue(host, SESSION, 'remove', { id: 'q1' }, QUEUE_CONTEXT),
    ).resolves.toEqual({ ok: false, reason: 'not-found' });
    expect(changeQueue).not.toHaveBeenCalled();
  });

  it('改写那一句时重新准备交付文本，并同时留下用户原文', async () => {
    const { host, changeQueue } = await setup('task-1');

    await expect(
      actOnExternalQueue(host, SESSION, 'update', { id: 'q1', text: '改过的一句' }, QUEUE_CONTEXT),
    ).resolves.toEqual({ ok: true });

    expect(changeQueue).toHaveBeenCalledWith('task-1', 'parent', 'update', {
      id: 'q1',
      text: '改过的一句（已转换）',
      sourceText: '改过的一句',
    });
  });

  it('其余动作原样转交：标识与批量标识照带，不带正文', async () => {
    const { host, changeQueue, runtime } = await setup('task-1');

    await actOnExternalQueue(host, SESSION, 'remove', { ids: ['q1', 'q2'] }, QUEUE_CONTEXT);
    await actOnExternalQueue(host, SESSION, 'promote', { id: 'q3' }, QUEUE_CONTEXT);

    expect(changeQueue.mock.calls).toEqual([
      ['task-1', 'parent', 'remove', { ids: ['q1', 'q2'] }],
      ['task-1', 'parent', 'promote', { id: 'q3' }],
    ]);
    expect(runtime.openSession).not.toHaveBeenCalled();
  });
});

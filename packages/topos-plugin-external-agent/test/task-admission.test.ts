import { expect, it, vi } from 'vitest';
import { createExternalManager } from '@/task-manager.js';
import { conversationMessaging, type HandoffReceipt } from '@/conversation-messaging.js';
import { readExternalConfig, upsertExternalProfile } from '@/config.js';
import { managerFixture } from '@test/manager-fixture.js';
import { handoffController } from '@/handoff-control.js';
import { settleInstruction } from '@/task-work.js';

async function fixture() {
  const base = managerFixture();
  const locks = new Map<string, Promise<unknown>>();
  base.docs.runExclusive = async <T>(key: string, action: () => Promise<T>) => {
    const previous = locks.get(key) ?? Promise.resolve();
    const next = previous.catch(() => {}).then(action);
    locks.set(key, next);
    try {
      return await next;
    } finally {
      if (locks.get(key) === next) {
        locks.delete(key);
      }
    }
  };
  const manager = createExternalManager(base.options);
  const profiles = (await readExternalConfig(base.docs)).profiles;
  const target = await manager.dispatch(
    {
      ...base.request,
      delivery: 'conversation',
      sessionId: 'target',
      profile: profiles.find((one) => one.id === 'claude')!,
    },
    async () => true,
  );
  const source = await manager.dispatch(
    {
      ...base.request,
      delivery: 'conversation',
      sessionId: 'source',
      profile: profiles.find((one) => one.id === 'codex')!,
    },
    async () => true,
  );
  const instruction = source.queue[0]!;
  const handoff: HandoffReceipt = {
    id: 'handoff',
    instructionId: instruction.id,
    rootId: instruction.id,
    depth: 1,
    targets: ['claude'],
    text: 'HANDOFF',
    expected: '',
    parallel: false,
    fingerprint: 'fingerprint',
    status: 'pending',
  };
  const ready = await manager.repository.patch(source.id, {
    status: 'completed',
    queue: [],
    turns: [{ ...instruction, input: { locator: 'input', bytes: 5 }, status: 'completed' }],
    handoffs: [handoff],
  });
  await settleInstruction(base.work, source, instruction, 'completed');
  const authorize = vi.fn(async (): Promise<boolean> => {
    throw new Error('缓存授权不应再次询问用户');
  });
  const messaging = conversationMessaging(manager, {
    authorize,
    async factory() {
      throw new Error('本用例不打开桥接');
    },
    async openSession() {
      throw new Error('本用例不读取对话');
    },
  });
  return { base, manager, target, source: ready, instruction, messaging, authorize };
}

it.each(['pause', 'cancel'] as const)(
  '已缓存目标授权不能跳过交接入队前的源状态检查：%s',
  async (operation) => {
    const f = await fixture();
    const list = f.manager.repository.list.bind(f.manager.repository);
    vi.spyOn(f.manager.repository, 'list').mockImplementationOnce(async (...args) => {
      if (operation === 'pause') {
        await handoffController(f.manager, () => f.messaging)(
          f.source.id,
          'owner',
          'workspace',
          true,
        );
      } else {
        await f.manager.cancel(f.source.id, 'owner', 'workspace');
      }
      return list(...args);
    });
    try {
      await f.messaging.drain(f.source, f.instruction);
      expect((await f.manager.repository.get(f.target.id)).queue.map((one) => one.id)).toEqual(
        f.target.queue.map((one) => one.id),
      );
      expect((await f.manager.repository.get(f.source.id)).handoffs?.[0]?.status).toBe('failed');
      expect(f.authorize).not.toHaveBeenCalled();
    } finally {
      await f.manager.dispose();
    }
  },
);

it('等待对话互斥期间的暂停在实际入队时生效', async () => {
  const f = await fixture();
  const entered = deferred();
  const release = deferred();
  const exclusive = f.base.docs.runExclusive;
  f.base.docs.runExclusive = async (key, action) => {
    if (key.includes('/conversation/')) {
      entered.resolve();
      await release.promise;
    }
    return exclusive(key, action);
  };
  try {
    const draining = f.messaging.drain(f.source, f.instruction);
    await entered.promise;
    await handoffController(f.manager, () => f.messaging)(f.source.id, 'owner', 'workspace', true);
    release.resolve();
    await draining;
    expect((await f.manager.repository.get(f.target.id)).queue).toEqual(f.target.queue);
    expect(f.authorize).not.toHaveBeenCalled();
  } finally {
    release.resolve();
    await f.manager.dispose();
  }
});

it('新目标批准后源暂停也不能创建可执行工作项或留下待执行队列', async () => {
  const f = await fixture();
  await upsertExternalProfile(f.base.docs, {
    id: 'gemini',
    name: 'Gemini CLI',
    provider: 'gemini',
    command: 'gemini',
    enabled: true,
  });
  f.authorize.mockResolvedValue(true);
  const source = await f.manager.repository.patch(f.source.id, {
    handoffs: f.source.handoffs!.map((entry) => ({ ...entry, targets: ['gemini'] })),
  });
  const workBefore = (await f.base.work.load()).length;
  vi.spyOn(f.base.options, 'audit').mockImplementation(async (task, action, outcome) => {
    if (
      task.profile.id === 'gemini' &&
      action === 'external-agent.authorization.resolved' &&
      outcome === 'approved'
    ) {
      await f.manager.repository.patch(source.id, { handoffsPaused: true });
    }
  });
  try {
    await f.messaging.drain(source, f.instruction);
    const target = (await f.manager.repository.list('owner', 'workspace')).find(
      (task) => task.profile.id === 'gemini',
    );
    expect(target).toMatchObject({ status: 'cancelled', queue: [] });
    expect((await f.base.work.load()).length).toBe(workBefore);
  } finally {
    await f.manager.dispose();
  }
});

it('正常交接保留缓存授权，并允许交回自身而不重复认领同一任务锁', async () => {
  const f = await fixture();
  const source = await f.manager.repository.patch(f.source.id, {
    handoffs: f.source.handoffs!.map((entry) => ({ ...entry, targets: ['codex'] })),
  });
  try {
    await f.messaging.drain(source, f.instruction);
    const next = await f.manager.repository.get(source.id);
    expect(next.queue).toHaveLength(1);
    expect(next.queue[0]?.inputId).toBe('handoff');
    expect(next.handoffs?.[0]?.error).toBeUndefined();
    expect(next.handoffs?.[0]?.status).toBe('dispatched');
    expect(f.authorize).not.toHaveBeenCalled();
  } finally {
    await f.manager.dispose();
  }
});

it('入队已持有源锁时，暂停必须等待该次入队提交后才返回', async () => {
  const f = await fixture();
  const writing = deferred();
  const release = deferred();
  const pauseAttempt = deferred();
  const save = f.manager.repository.save.bind(f.manager.repository);
  vi.spyOn(f.manager.repository, 'save').mockImplementation(async (task, event) => {
    if (task.id === f.target.id && task.queue.length > f.target.queue.length) {
      writing.resolve();
      await release.promise;
    }
    return save(task, event);
  });
  let paused = false;
  try {
    const draining = f.messaging.drain(f.source, f.instruction);
    await writing.promise;
    const exclusive = f.base.docs.runExclusive;
    f.base.docs.runExclusive = (key, action) => {
      const result = exclusive(key, action);
      if (key.endsWith(`/${f.source.id}.json`)) {
        pauseAttempt.resolve();
      }
      return result;
    };
    const pausing = handoffController(f.manager, () => f.messaging)(
      f.source.id,
      'owner',
      'workspace',
      true,
    ).then(() => {
      paused = true;
    });
    await pauseAttempt.promise;
    expect(paused).toBe(false);
    release.resolve();
    await Promise.all([draining, pausing]);
    expect(paused).toBe(true);
    expect((await f.manager.repository.get(f.target.id)).queue).toHaveLength(2);
  } finally {
    release.resolve();
    await f.manager.dispose();
  }
});

it('相反方向的双任务准入按同一锁顺序完成，不互相等待', async () => {
  const f = await fixture();
  const checked: string[] = [];
  try {
    await Promise.all([
      f.manager.repository.mutate(f.source.id, async (task) => task, {
        sourceId: f.target.id,
        assert(task) {
          checked.push(task.id);
        },
      }),
      f.manager.repository.mutate(f.target.id, async (task) => task, {
        sourceId: f.source.id,
        assert(task) {
          checked.push(task.id);
        },
      }),
    ]);
    expect(new Set(checked)).toEqual(new Set([f.source.id, f.target.id]));
  } finally {
    await f.manager.dispose();
  }
});

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

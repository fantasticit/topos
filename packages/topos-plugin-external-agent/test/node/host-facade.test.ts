/**
 * Host facade 是一层**只转发的窄端口**：每个用例级方法原样把参数交给 owner runtime 里对应的那一处，
 * 原样交回结果；领域 manager、adapter 与资源关闭权不经它外泄。
 *
 * 判据是「谁被调到、带着什么参数、回的是不是那一份」——两条方法接反（例如 `getTask` 去调了
 * 列表）时这里当场变红。
 */
import { describe, expect, it, vi } from 'vitest';

import { createExternalHostFacade, type ExternalOwnedRuntime } from '@/node/host-runtime.js';

function fakeRuntime() {
  const fn = (name: string) => vi.fn((..._args: unknown[]) => `result:${name}`);
  const runtime = {
    ready: Promise.resolve('ready'),
    monitor: { read: fn('monitor.read'), subscribe: fn('monitor.subscribe') },
    manager: {
      repository: { list: fn('repository.list'), get: fn('repository.get') },
      options: {
        journal: {
          text: fn('journal.text'),
          read: fn('journal.read'),
          append: fn('journal.append'),
        },
      },
      cancel: fn('manager.cancel'),
      wait: fn('manager.wait'),
      diff: fn('manager.diff'),
      merge: fn('manager.merge'),
    },
    setHandoffsPaused: fn('setHandoffsPaused'),
    readConversation: fn('readConversation'),
    openSession: fn('openSession'),
    submit: fn('submit'),
    submitConversation: fn('submitConversation'),
    memberTaskRunner: fn('memberTaskRunner'),
    readEngineQuota: fn('readEngineQuota'),
  };
  return runtime;
}

type Fake = ReturnType<typeof fakeRuntime>;

const ROUTES: readonly [string, (runtime: Fake) => ReturnType<typeof vi.fn>, string][] = [
  ['readMonitor', (runtime) => runtime.monitor.read, 'monitor.read'],
  ['subscribeMonitor', (runtime) => runtime.monitor.subscribe, 'monitor.subscribe'],
  ['listTasks', (runtime) => runtime.manager.repository.list, 'repository.list'],
  ['getTask', (runtime) => runtime.manager.repository.get, 'repository.get'],
  ['readTaskInput', (runtime) => runtime.manager.options.journal.text, 'journal.text'],
  ['readTaskLog', (runtime) => runtime.manager.options.journal.read, 'journal.read'],
  ['appendTaskEvent', (runtime) => runtime.manager.options.journal.append, 'journal.append'],
  ['cancelTask', (runtime) => runtime.manager.cancel, 'manager.cancel'],
  ['waitTask', (runtime) => runtime.manager.wait, 'manager.wait'],
  ['diffTask', (runtime) => runtime.manager.diff, 'manager.diff'],
  ['mergeTask', (runtime) => runtime.manager.merge, 'manager.merge'],
  ['setHandoffsPaused', (runtime) => runtime.setHandoffsPaused, 'setHandoffsPaused'],
  ['readConversation', (runtime) => runtime.readConversation, 'readConversation'],
  ['openSession', (runtime) => runtime.openSession, 'openSession'],
  ['submit', (runtime) => runtime.submit, 'submit'],
  ['submitConversation', (runtime) => runtime.submitConversation, 'submitConversation'],
  ['memberTaskRunner', (runtime) => runtime.memberTaskRunner, 'memberTaskRunner'],
  ['readEngineQuota', (runtime) => runtime.readEngineQuota, 'readEngineQuota'],
];

describe('Host facade 只转发', () => {
  it.each(ROUTES)('%s 原样转给 owner runtime 的对应入口', (method, target, result) => {
    const runtime = fakeRuntime();
    const facade = createExternalHostFacade(
      runtime as unknown as ExternalOwnedRuntime,
    ) as unknown as Record<string, (...args: unknown[]) => unknown>;
    const args = [`${method}-a`, { nested: method }, 3];

    expect(facade[method]?.(...args)).toBe(`result:${result}`);
    expect(target(runtime).mock.calls).toEqual([args]);
    const others = ROUTES.filter(([name]) => name !== method).map(([, other]) => other(runtime));
    expect(others.every((other) => other.mock.calls.length === 0)).toBe(true);
  });

  it('ready 读的是 runtime 当下那一份，不在构造时抓快照', async () => {
    const runtime = fakeRuntime();
    const facade = createExternalHostFacade(runtime as unknown as ExternalOwnedRuntime);
    runtime.ready = Promise.resolve('later');

    await expect(facade.ready).resolves.toBe('later');
  });

  it('不外泄 manager、adapter 与关闭权', () => {
    const facade = createExternalHostFacade(fakeRuntime() as unknown as ExternalOwnedRuntime);

    for (const key of ['manager', 'adapters', 'close', 'quiesce', 'monitor']) {
      expect(facade).not.toHaveProperty(key);
    }
    expect(Object.isFrozen(facade)).toBe(true);
  });
});

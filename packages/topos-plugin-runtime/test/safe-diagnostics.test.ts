import { expect, it, vi } from 'vitest';
import { createPluginContributionRegistry } from '@/contribution-registry.js';
import { collectSafeDiagnostics } from '@/safe-diagnostics.js';

it('只调用声明离线安全收集的贡献，卸载期间的结果不能发布', async () => {
  const registry = createPluginContributionRegistry();
  const plugin = { id: 'sample-a', version: '1.0.0', generation: 1 };
  let calls = 0;
  registry.register(plugin, 'diagnostic', 'old', {
    probe: () => {
      calls += 1;
    },
  });
  let finish!: (value: unknown) => void;
  registry.register(plugin, 'diagnostic', 'safe', {
    offline: true,
    collect: () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  });
  const pending = collectSafeDiagnostics(registry, {
    userId: 'u1',
    workspaceId: 'w1',
    runtime: {} as never,
    signal: new AbortController().signal,
  });
  await registry.drain(plugin);
  finish([{ code: 'ready', at: 1, level: 'info', fields: { count: 2 } }]);
  const result = await pending;
  expect(calls).toBe(0);
  expect(result[0]?.entries).toEqual([]);
  expect(result[0]?.issue).toBe('unavailable');
});

it('空选择不调用贡献，取消不依赖贡献方兑现Promise', async () => {
  const registry = createPluginContributionRegistry();
  let calls = 0;
  registry.register({ id: 'sample-a', version: '1', generation: 1 }, 'diagnostic', 'safe', {
    offline: true,
    collect: () => {
      calls += 1;
      return new Promise(() => undefined);
    },
  });
  const controller = new AbortController();
  const context = {
    userId: 'u1',
    workspaceId: '',
    runtime: {} as never,
    signal: controller.signal,
  };
  expect(await collectSafeDiagnostics(registry, context, [])).toEqual([]);
  expect(calls).toBe(0);
  const collecting = collectSafeDiagnostics(registry, context, ['sample-a:safe']);
  await Promise.resolve();
  controller.abort();
  await expect(collecting).rejects.toBeDefined();
});

it('安全收集超时隔离且向贡献方传播中止', async () => {
  const deadline = new AbortController();
  const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(deadline.signal);
  try {
    const registry = createPluginContributionRegistry();
    let received: AbortSignal | undefined;
    registry.register({ id: 'sample-a', version: '1', generation: 1 }, 'diagnostic', 'safe', {
      offline: true,
      collect: (context: { signal: AbortSignal }) => {
        received = context.signal;
        return new Promise(() => undefined);
      },
    });
    const collecting = collectSafeDiagnostics(registry, {
      userId: 'u1',
      workspaceId: '',
      runtime: {} as never,
      signal: new AbortController().signal,
    });
    await Promise.resolve();
    deadline.abort(new Error('测试截止'));
    expect((await collecting)[0]).toMatchObject({ issue: 'unavailable', entries: [] });
    expect(received?.aborted).toBe(true);
  } finally {
    timeout.mockRestore();
  }
});

it('总读取配额按来源分配，耗尽后不调用剩余收集器', async () => {
  const registry = createPluginContributionRegistry();
  const allowances: number[] = [];
  for (const id of ['a', 'b', 'c']) {
    registry.register({ id: 'sample-a', version: '1', generation: 1 }, 'diagnostic', id, {
      offline: true,
      collect: async (context: { maxReadBytes: number }) => {
        allowances.push(context.maxReadBytes);
        return [];
      },
    });
  }
  const result = await collectSafeDiagnostics(registry, {
    userId: 'u1',
    runtime: {} as never,
    signal: new AbortController().signal,
    maxReadBytes: 10 * 1024 * 1024,
  });
  expect(allowances).toEqual([8 * 1024 * 1024, 2 * 1024 * 1024]);
  expect(result[2]?.issue).toBe('truncated');
});

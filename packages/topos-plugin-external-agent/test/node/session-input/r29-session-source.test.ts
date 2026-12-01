import { expect, it, vi } from 'vitest';
import type { DocStore } from '@topos/core';
import { sessionExecutorOf } from '@/node/session-input/session-source.js';
import type { ExternalTask } from '@/task-types.js';

/** 本文件只关心来源（提供方）；执行者的名字由 `p0c-executor-identity.test.ts` 覆盖。 */
const sessionProviderOf = async (...args: Parameters<typeof sessionExecutorOf>) =>
  (await sessionExecutorOf(...args))?.provider;
const docs = { read: vi.fn(async () => null) } as unknown as DocStore;
it('最近真实任务决定来源，隔离用户、工作区和所属会话，显示名不参与匹配', async () => {
  const task = (overrides: Record<string, unknown>) =>
    ({
      userId: 'u1',
      workspaceId: 'w1',
      ownerSessionId: 's1',
      id: 't1',
      createdAt: 1,
      lastInstruction: { id: 'i1' },
      profile: { provider: 'claude', name: '重命名档案' },
      ...overrides,
    }) as unknown as ExternalTask;
  const tasks = [
    task({}),
    task({ id: 't2', createdAt: 2, profile: { provider: 'codex', name: '任意名称' } }),
    task({ userId: 'u2', createdAt: 99 }),
    task({ workspaceId: 'w2', createdAt: 100 }),
    task({ ownerSessionId: 's2', createdAt: 101 }),
  ];
  expect(
    await sessionProviderOf(docs, 'u1', { workspaceId: 'w1', sessionId: 's1' }, async () => tasks),
  ).toBe('codex');
  expect(
    await sessionProviderOf(docs, 'u1', { workspaceId: 'w3', sessionId: 's1' }, async () => tasks),
  ).toBeUndefined();
});

// P0-C 裁决 D2 起，最近一次实际执行优先；还没有执行事实时由固定绑定给出来源。
it('没有执行事实时由固定绑定给出来源，来源只取声明资源且不改变排序语义', async () => {
  const { externalSessionProjection } = await import('@/node/session-input/index.js');
  const { bindExternalSession } = await import('@/session-binding.js');
  const values = new Map<string, string>();
  const store = {
    read: async (key: string) => values.get(key) ?? null,
    write: async (key: string, value: string) => {
      values.set(key, value);
    },
    runExclusive: async (_key: string, action: () => Promise<void>) => action(),
  } as unknown as DocStore;
  await bindExternalSession(store, {
    engine: 'external',
    userId: 'u1',
    workspaceId: 'w1',
    sessionId: 's1',
    agent: 'claude',
    project: '/workspace',
  });
  expect(
    await sessionProviderOf(store, 'u1', { workspaceId: 'w1', sessionId: 's1' }, async () => []),
  ).toBe('claude');
  const inputs = {
    isDelegated: async () => false,
    sessionExecutor: async () => ({ name: '测试档案', provider: 'claude' }),
  };
  const projection = externalSessionProjection(
    () => inputs as never,
    [{ id: 'claude', src: 'data:image/png;base64,AA==' }],
  );
  const result = await projection.project({
    userId: 'u1',
    runtime: { docs: store },
    session: { workspaceId: 'w1', sessionId: 's1' },
  } as never);
  expect(result).toMatchObject({ executorIcon: 'data:image/png;base64,AA==', reusable: false });
  expect(result?.pinned).toBeUndefined();
});

it('拒绝授权的任务没有执行事实，不覆盖实际来源；执行后取消保留来源', async () => {
  const make = (overrides: Record<string, unknown>) =>
    ({
      userId: 'u1',
      workspaceId: 'w1',
      ownerSessionId: 's1',
      id: 't1',
      createdAt: 1,
      lastInstruction: { id: 'i1' },
      profile: { provider: 'codex' },
      ...overrides,
    }) as unknown as ExternalTask;
  const ran = make({ status: 'cancelled' });
  const denied = make({
    id: 't2',
    createdAt: 2,
    status: 'cancelled',
    lastInstruction: undefined,
    profile: { provider: 'claude' },
  });
  expect(
    await sessionProviderOf(docs, 'u1', { workspaceId: 'w1', sessionId: 's1' }, async () => [
      ran,
      denied,
    ]),
  ).toBe('codex');
});

it('仅执行者事实变化发公开清单失效，同运行的流事件不重复失效', async () => {
  const { createSessionSourceNotifier } = await import('@/node/session-input/session-source.js');
  const changed = vi.fn();
  const observe = createSessionSourceNotifier('u1', changed);
  const base = {
    userId: 'u1',
    workspaceId: 'w1',
    ownerSessionId: 's1',
    id: 't1',
    createdAt: 1,
    profile: { provider: 'codex' },
  } as unknown as ExternalTask;
  observe(base);
  expect(changed).not.toHaveBeenCalled();
  const started = { ...base, lastInstruction: { id: 'i1', text: '测试', at: 1 } };
  observe(started);
  observe(started);
  expect(changed).toHaveBeenCalledTimes(1);
  observe({
    ...started,
    id: 't2',
    createdAt: 2,
    profile: { ...started.profile, provider: 'claude' },
  });
  expect(changed).toHaveBeenCalledTimes(2);
});

it('绑定档案被删除后，持久的已执行任务仍能提供来源', async () => {
  const { bindExternalSession } = await import('@/session-binding.js');
  const values = new Map<string, string>();
  const store = {
    read: async (key: string) => values.get(key) ?? null,
    write: async (key: string, value: string) => {
      values.set(key, value);
    },
    runExclusive: async (_key: string, action: () => Promise<void>) => action(),
  } as unknown as DocStore;
  const { upsertExternalProfile, removeExternalProfile } = await import('@/config.js');
  await upsertExternalProfile(store, {
    id: 'removed-profile',
    name: '测试档案',
    provider: 'claude',
    command: 'test-runtime',
    enabled: true,
  });
  await bindExternalSession(store, {
    engine: 'external',
    userId: 'u1',
    workspaceId: 'w1',
    sessionId: 's1',
    agent: 'removed-profile',
    project: '/workspace',
  });
  await removeExternalProfile(store, 'removed-profile');
  const task = {
    userId: 'u1',
    workspaceId: 'w1',
    ownerSessionId: 's1',
    id: 't1',
    createdAt: 1,
    lastInstruction: { id: 'i1' },
    profile: { provider: 'claude' },
  } as unknown as ExternalTask;
  expect(
    await sessionProviderOf(store, 'u1', { workspaceId: 'w1', sessionId: 's1' }, async () => [
      task,
    ]),
  ).toBe('claude');
});

it('真实发行清单为每一个默认启用执行者提供可用于侧栏的资源', async () => {
  const { readFileSync } = await import('node:fs');
  const { externalConfigOf } = await import('@/config.js');
  const { externalSessionProjection } = await import('@/node/session-input/index.js');
  const manifest = JSON.parse(
    readFileSync(new URL('../../../package.json', import.meta.url), 'utf8'),
  ).toposPlugin;
  for (const profile of externalConfigOf({}).profiles.filter((one) => one.enabled)) {
    const inputs = {
      isDelegated: async () => false,
      sessionExecutor: async () => ({ name: profile.name, provider: profile.provider }),
    };
    const projection = externalSessionProjection(
      () => inputs as never,
      manifest.declares.brandIcons,
    );
    const result = await projection.project({
      userId: 'u1',
      runtime: { docs },
      session: { workspaceId: 'w1', sessionId: 's1' },
    } as never);
    expect(result?.executorIcon).toMatch(/^data:image\/(png|webp|svg\+xml);base64,/u);
    expect(result!.executorIcon!.length).toBeLessThanOrEqual(16_384);
  }
});

import { expect, it } from 'vitest';
import { createCompanionControl } from '@/control.js';
import { companionStore } from '@/store.js';
import { fixture } from '@/../test/fixture.js';
import type { Companion } from '@/types.js';

it('仅有旧专家时补建唯一身份，原实例及独立会话与工具偏好逐字保留', async () => {
  const f = fixture();
  const control = createCompanionControl();
  const legacy = (await control.handle(f.context, 'companions.create', {
    name: '梅莉',
    definitionId: 'custom',
    requestId: 'legacy',
    tools: [],
  })) as Companion;
  const store = companionStore(f.docs, 'local', 'w1');
  const before = await store.read();
  const section = (await control.handle(f.context, 'companions.sidebar', {})) as {
    items: { key: string }[];
    actions: { key: string }[];
  };
  expect(section.items).toHaveLength(1);
  expect(section.items[0]?.key).not.toBe(legacy.id);
  expect(section.actions.some((one) => one.key === 'create')).toBe(false);
  const after = await store.read();
  expect(after.companions.find((one) => one.id === legacy.id)).toEqual(before.companions[0]);
  expect(after.messages).toEqual(before.messages);
  expect(after.links).toContainEqual(before.links[0]);
  await control.handle(f.context, 'companions.sidebar', {});
  expect((await store.read()).companions).toHaveLength(2);
  await control.handle(f.context, 'companions.ensure-main', { id: legacy.id });
  expect(f.sessions.get(legacy.canonicalSessionId)).toBe('w1');
  expect(f.submit).not.toHaveBeenCalled();
});

it('多个默认候选只投影一个产品身份，保留自定义快照与归档状态', async () => {
  const f = fixture();
  const control = createCompanionControl();
  const list = () => control.handle(f.context, 'companions.list', {}) as Promise<Companion[]>;
  const [first] = await list();
  const store = companionStore(f.docs, 'local', 'w1');
  await store.update((state) => {
    state.companions[0]!.name = '自定义原名';
    const extra = structuredClone(first!);
    extra.id = 'another-default';
    state.companions.push(extra);
  });
  const before = await store.read();
  const section = (await control.handle(f.context, 'companions.sidebar', {})) as {
    items: { key: string }[];
  };
  expect(section.items.map((one) => one.key)).toEqual([first!.id]);
  expect((await store.read()).companions).toEqual(before.companions);
});

import { describe, expect, it, vi } from 'vitest';
import { createCompanionControl } from '@/control.js';
import { fixture } from '@/../test/fixture.js';

describe('侧栏公开投影', () => {
  it('按当前工作区列出真实实例，并把导航输入交给本插件路由', async () => {
    const f = fixture();
    const control = createCompanionControl();
    const one = (await control.handle(f.context, 'companions.create', {
      requestId: 'create',
      name: '文档核对',
      definitionId: 'role',
    })) as { id: string; conversationId: string };
    const section = (await control.handle(f.context, 'companions.sidebar', {})) as {
      items: { key: string; input: unknown }[];
      actions: unknown[];
    };
    expect(section.items).toHaveLength(1);
    expect(section.items[0]).toMatchObject({
      key: one.id,
      input: { view: 'conversation', conversationId: one.conversationId },
    });
    const foreign = (await control.handle(
      { ...f.context, workspaceId: 'w2' },
      'companions.sidebar',
      {},
    )) as { items: unknown[] };
    expect(foreign.items).toHaveLength(1);
    expect(foreign.items).not.toContainEqual(expect.objectContaining({ key: one.id }));
    expect(section.actions.length).toBeGreaterThan(0);
  });
});

// 摘要是可选增强，持久名册不能被日志读取失败一起抹去。
it('重启后摘要失败仍保留卡片，切换工作区返回后可准备主会话', async () => {
  const f = fixture();
  let control = createCompanionControl();
  const one = (await control.handle(f.context, 'companions.create', {
    requestId: 'restart',
    name: '核对助理',
    definitionId: 'role',
  })) as { id: string; canonicalSessionId: string };
  f.sessions.clear();
  control = createCompanionControl();
  f.context.agent!.sessionSummary = vi.fn(async () => {
    throw new Error('日志不可用');
  });
  const section = (await control.handle(f.context, 'companions.sidebar', {})) as {
    items: {
      key: string;
      sessionId: string;
      openSession: { method: string; input: Record<string, unknown> };
    }[];
  };
  expect(section.items).toHaveLength(1);
  expect(section.items[0]?.key).toBe(one.id);
  await control.handle({ ...f.context, workspaceId: 'w2' }, 'companions.sidebar', {});
  const returned = (await control.handle(f.context, 'companions.sidebar', {})) as typeof section;
  const item = returned.items[0]!;
  const opened = await control.handle(f.context, item.openSession.method, item.openSession.input);
  expect(opened).toMatchObject({ sessionId: one.canonicalSessionId });
  expect(f.sessions.get(one.canonicalSessionId)).toBe('w1');
});

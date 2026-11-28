import { describe, expect, it } from 'vitest';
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

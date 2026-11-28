import { describe, expect, it, vi } from 'vitest';
import { createCompanionControl } from '@/control.js';
import { fixture } from '@/../test/fixture.js';
import type { Companion } from '@/types.js';

describe('默认伙伴与持续对话入口', () => {
  it('首次列表创建一位，重开保持主会话，归档后不自动复活', async () => {
    const f = fixture();
    const control = createCompanionControl();
    const list = () => control.handle(f.context, 'companions.list', {}) as Promise<Companion[]>;
    const first = await list();
    expect(first).toHaveLength(1);
    const save = vi
      .mocked(f.context.peers!.call)
      .mock.calls.find((args) => args[1] === 'team.agents.save');
    expect((save?.[2] as { profile: { tools: string[] } }).profile.tools).toEqual([]);
    const reopened = (await createCompanionControl().handle(
      f.context,
      'companions.list',
      {},
    )) as Companion[];
    expect(reopened[0]?.canonicalSessionId).toBe(first[0]?.canonicalSessionId);
    await control.handle(f.context, 'companions.set-status', {
      id: first[0]!.id,
      expectedRevision: first[0]!.revision,
      status: 'archived',
      requestId: 'archive',
    });
    const section = (await control.handle(f.context, 'companions.sidebar', {})) as {
      items: unknown[];
      actions: { key: string; input: { view: string } }[];
    };
    expect(section.items).toHaveLength(0);
    expect(section.actions.map(({ key, input }) => [key, input.view])).toEqual([
      ['create', 'create'],
      ['manage', 'list'],
    ]);
  });
});

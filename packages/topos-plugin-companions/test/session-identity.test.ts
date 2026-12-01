import { describe, expect, it, vi } from 'vitest';
import { fixture } from '@/../test/fixture.js';
import { createCompanionControl } from '@/control.js';
import type { Companion } from '@/types.js';
describe('平台持续对话接线', () => {
  it.each(['本机用户', undefined])(
    '默认身份不注入静态发言，首次发言仍由主模型生成：%s',
    async (displayName) => {
      const f = fixture();
      const initialize = vi.fn(async () => undefined);
      f.context.agent!.initializeSession = initialize;
      Object.assign(f.context, { userProfile: { read: async () => ({ displayName }) } });
      const control = createCompanionControl();
      const items = (await control.handle(f.context, 'companions.list', {})) as Companion[];
      const one = items[0]!;
      expect(initialize).toHaveBeenCalledWith(
        one.canonicalSessionId,
        'w1',
        expect.objectContaining({
          presentation: expect.objectContaining({
            hidden: true,
            reusable: false,
            identity: expect.objectContaining({ name: one.name }),
          }),
          greeting: undefined,
        }),
      );
      expect(f.submit).not.toHaveBeenCalled();
      await expect(
        control.handle(f.context, 'companions.set-status', {
          id: one.id,
          expectedRevision: one.revision,
          requestId: 'delete',
          status: 'deleted',
        }),
      ).rejects.toMatchObject({ code: 'DEFAULT_PROTECTED' });
    },
  );
});

it('评论复用独立平台会话并绑定同一实例，重复打开不新建主题', async () => {
  const f = fixture();
  const initialize = vi.fn(async () => undefined);
  f.context.agent!.initializeSession = initialize;
  const control = createCompanionControl();
  const [one] = (await control.handle(f.context, 'companions.list', {})) as Companion[];
  const params = { companionId: one!.id, messageId: 'answer-one', text: '原消息正文' };
  const first = (await control.handle(f.context, 'companions.comment', params)) as {
    sessionId: string;
  };
  const second = (await control.handle(f.context, 'companions.comment', params)) as {
    sessionId: string;
  };
  expect(first).toEqual(second);
  expect(first.sessionId).not.toBe(one!.canonicalSessionId);
  expect(initialize).toHaveBeenLastCalledWith(
    first.sessionId,
    'w1',
    expect.objectContaining({
      presentation: expect.objectContaining({ hidden: true, reusable: false }),
    }),
  );
  expect(f.selectSummon).toHaveBeenLastCalledWith('w1', first.sessionId, {
    provider: '@topos/plugin-companions',
    id: one!.id,
  });
  expect(f.submit).not.toHaveBeenCalled();
});

it('资料更新只改实例副本，能力选择保持失联旧项且拒绝新增未知工具，重置保留档案身份并新建主会话', async () => {
  const f = fixture();
  f.context.agent!.listTools = async () => [{ id: 'check', name: '检查', available: true }];
  const control = createCompanionControl();
  const [one] = (await control.handle(f.context, 'companions.list', {})) as Companion[];
  const updated = (await control.handle(f.context, 'companions.update', {
    id: one!.id,
    expectedRevision: one!.revision,
    requestId: 'edit',
    name: '资料助理',
    instructions: '逐条检查',
    tools: ['check'],
  })) as Companion;
  expect(updated.definition.persona.body).toBe('逐条检查');
  expect(updated.toolNames).toEqual(['check']);
  f.context.agent!.listTools = async () => [];
  const preserved = (await control.handle(f.context, 'companions.update', {
    id: updated.id,
    expectedRevision: updated.revision,
    requestId: 'rename',
    name: '核对助理',
    tools: ['check'],
  })) as Companion;
  expect(preserved.toolNames).toEqual(['check']);
  await expect(
    control.handle(f.context, 'companions.update', {
      id: preserved.id,
      expectedRevision: preserved.revision,
      requestId: 'unknown',
      name: preserved.name,
      tools: ['unknown'],
    }),
  ).rejects.toMatchObject({ code: 'CAPABILITY_UNAVAILABLE' });
  const reset = (await control.handle(f.context, 'companions.reset', {
    id: preserved.id,
    expectedRevision: preserved.revision,
    requestId: 'reset',
  })) as Companion;
  expect(reset.canonicalSessionId).not.toBe(one!.canonicalSessionId);
  expect(reset.id).toBe(one!.id);
  expect(reset.toolNames).toBeUndefined();
  expect(reset.definition.persona.body).not.toBe(updated.definition.persona.body);
});

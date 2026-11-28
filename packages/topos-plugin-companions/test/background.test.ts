import { describe, expect, it, vi } from 'vitest';
import { createCompanionControl } from '@/control.js';
import { companionBackground } from '@/background.js';
import type { Companion, Turn } from '@/types.js';
import { fixture } from '@/../test/fixture.js';

describe('后台恢复与终态订阅', () => {
  it('持久账本在新控制实例中恢复，事件投递结果，关闭取消自己的运行', async () => {
    const f = fixture();
    const first = createCompanionControl();
    const a = (await first.handle(f.context, 'companions.create', {
      requestId: 'a',
      name: '核对',
      definitionId: 'role',
    })) as Companion;
    const sent = (await first.handle(f.context, 'conversations.send', {
      requestId: 'm',
      conversationId: a.conversationId,
      text: '核对',
    })) as { turn: Turn };
    const step = sent.turn.steps[0]!;
    const second = createCompanionControl();
    const background = await companionBackground(second).start(f.context);
    expect(f.submit).toHaveBeenCalledTimes(1);
    f.outcomes.set(step.inputId, {
      seen: true,
      settled: true,
      status: 'ok',
      text: '核对结果',
      attachments: [],
    });
    f.emit();
    await vi.waitFor(async () => {
      const result = (await second.handle(f.context, 'conversations.get', {
        id: a.conversationId,
      })) as { messages: unknown[] };
      expect(result.messages).toHaveLength(2);
    });
    await second.handle(f.context, 'conversations.send', {
      requestId: 'next',
      conversationId: a.conversationId,
      text: '复核',
    });
    await background.close();
    expect(f.cancel).toHaveBeenCalledWith(step.sessionId);
    const result = (await second.handle(f.context, 'conversations.get', {
      id: a.conversationId,
    })) as { turns: Turn[] };
    expect(result.turns.at(-1)?.status).toBe('stopping');
    expect(f.submit).toHaveBeenCalledTimes(2);
  });
});

it('启动逐工作区检查已有主会话，重复启动保持同一主线且不新增默认档案', async () => {
  const f = fixture();
  const control = createCompanionControl();
  const one = (await control.handle(f.context, 'companions.create', {
    requestId: 'startup',
    name: '核对',
    definitionId: 'role',
  })) as Companion;
  const restore = vi.fn(async (_sessionId: string, _workspaceId: string) => true);
  f.context.agent!.restoreSession = restore;
  const background = companionBackground(control);
  const first = await background.start(f.context);
  await first.close();
  const second = await background.start(f.context);
  await second.close();
  expect(restore.mock.calls).toEqual([
    [one.canonicalSessionId, 'w1'],
    [one.canonicalSessionId, 'w1'],
  ]);
  expect(await control.handle(f.context, 'companions.get', { id: one.id })).toMatchObject({
    canonicalSessionId: one.canonicalSessionId,
  });
});

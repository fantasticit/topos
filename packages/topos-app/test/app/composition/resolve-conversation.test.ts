import { afterEach, expect, it, vi } from 'vitest';
import { resolveConversation } from '@/app/composition/resolve-conversation.js';
afterEach(() => vi.useRealTimers());
it('无应答解析有界拒绝，晚到结果不能触发继续导航', async () => {
  vi.useFakeTimers();
  let complete!: (value: unknown) => void;
  const next = vi.fn();
  const call = vi.fn(
    () =>
      new Promise((resolve) => {
        complete = resolve;
      }),
  );
  const pending = resolveConversation({ call }, 'w1', 'private').then(next);
  const rejected = expect(pending).rejects.toThrow();
  await vi.advanceTimersByTimeAsync(12000);
  await rejected;
  complete({ workspaceId: 'w1', sessionId: 'private', phase: 'idle' });
  await Promise.resolve();
  expect(next).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});
it('成功解析保存隐藏身份，错误归属拒绝', async () => {
  const value = {
    workspaceId: 'w1',
    sessionId: 'private',
    phase: 'idle',
    presentation: { hidden: true, identity: { name: '本机助理' } },
  };
  expect(await resolveConversation({ call: async () => value }, 'w1', 'private')).toMatchObject(
    value,
  );
  await expect(resolveConversation({ call: async () => value }, 'w2', 'private')).rejects.toThrow();
});

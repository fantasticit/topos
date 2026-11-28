import { expect, it, vi } from 'vitest';
import { performConversationRequest } from '@/app/routing/plugin-surface-requests.js';
it('直接打开隐藏归属的会话使用权威解析，不要求出现在可见任务列表', async () => {
  const call = vi.fn(async () => ({
    sessionId: 'private',
    workspaceId: 'w',
    presentation: { hidden: true },
  }));
  const open = vi.fn();
  const platform = {
    workspace: { id: 'w', name: '本机项目' },
    conversations: [],
    onOpenConversationById: open,
  };
  await performConversationRequest(
    { call },
    platform,
    { capability: 'conversation.open', input: { workspaceId: 'w', sessionId: 'private' } },
    { pluginId: '@fixture/owner' },
  );
  expect(call).toHaveBeenCalledWith('session.resolve', { workspaceId: 'w', sessionId: 'private' });
  expect(open).toHaveBeenCalledWith('w', 'private');
});
it('会话解析失败时不导航', async () => {
  const open = vi.fn();
  await expect(
    performConversationRequest(
      {
        call: vi.fn(async () => {
          throw new Error('not found');
        }),
      },
      { workspace: { id: 'w', name: '本机项目' }, onOpenConversationById: open },
      { capability: 'conversation.open', input: { workspaceId: 'w', sessionId: 'missing' } },
      { pluginId: '@fixture/owner' },
    ),
  ).rejects.toThrow();
  expect(open).not.toHaveBeenCalled();
});

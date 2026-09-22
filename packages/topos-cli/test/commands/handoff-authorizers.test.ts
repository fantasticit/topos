import { expect, it } from 'vitest';
import { createHandoffAuthorizers } from '@/commands/handoff-authorizers.js';
import type { AuthorizeTask } from '@topos/plugin-external-agent';

it('同名会话按工作区分别授权，旧通道注销不会删除替换后的通道', async () => {
  const channels = createHandoffAuthorizers();
  const request = (workspaceId: string) =>
    ({ task: { workspaceId, ownerSessionId: 'same' } }) as Parameters<AuthorizeTask>[0];
  const removeA = channels.register('same', 'a', async () => true);
  channels.register('same', 'b', async () => false);
  expect(await channels.authorize(request('a'))).toBe(true);
  expect(await channels.authorize(request('b'))).toBe(false);
  channels.register('same', 'a', async () => true);
  removeA();
  expect(await channels.authorize(request('a'))).toBe(true);
  expect(await channels.authorize(request('missing'))).toBe(false);
});

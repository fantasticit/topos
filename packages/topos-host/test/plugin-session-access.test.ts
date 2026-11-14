import { openSessionLog } from '@topos/core';
import { describe, expect, it, vi } from 'vitest';

import { markSessionArchived } from '@/archived-sessions.js';
import { createPluginSessionAccess } from '@/plugin-session-access.js';

import { openWorkspace, withHost } from '@test/support.js';

describe('插件会话访问面', () => {
  it('轻量合并持久与未落盘会话，并按工作区隔离且不调用展示链', async () => {
    await withHost(async (host) => {
      await openWorkspace(host, 'w1');
      await openWorkspace(host, 'w2');
      const first = await host.workspaceOf('w1');
      const second = await host.workspaceOf('w2');
      await openSessionLog({ store: first.events, sessionId: 'persisted' }).append([
        { type: 'session.started', sessionId: 'persisted' },
      ]);
      await openSessionLog({ store: second.events, sessionId: 'other-persisted' }).append([
        { type: 'session.started', sessionId: 'other-persisted' },
      ]);
      await host.createSession('live-empty', 'w1');
      await host.createSession('live-persisted', 'w1');
      await openSessionLog({ store: first.events, sessionId: 'live-persisted' }).append([
        { type: 'session.started', sessionId: 'live-persisted' },
      ]);
      await host.createSession('other-live', 'w2');
      const presentationList = vi
        .spyOn(host, 'listSessions')
        .mockRejectedValue(new Error('插件标识列表不得调用会话展示链'));

      try {
        await expect(createPluginSessionAccess(host).list('w1')).resolves.toEqual([
          { sessionId: 'live-persisted', workspaceId: 'w1' },
          { sessionId: 'persisted', workspaceId: 'w1' },
          { sessionId: 'live-empty', workspaceId: 'w1' },
        ]);
        const access = createPluginSessionAccess(host);
        await expect(access.exists?.('w1', 'persisted')).resolves.toBe(true);
        await expect(access.exists?.('w1', 'live-empty')).resolves.toBe(true);
        await expect(access.exists?.('w1', 'other-persisted')).resolves.toBe(false);
        await expect(access.exists?.('w1', 'other-live')).resolves.toBe(false);
        await markSessionArchived(first, 'persisted');
        await expect(access.exists?.('w1', 'persisted')).resolves.toBe(false);
        expect(presentationList).not.toHaveBeenCalled();
      } finally {
        presentationList.mockRestore();
      }
    });
  });
});

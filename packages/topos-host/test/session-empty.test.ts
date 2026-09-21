import { describe, expect, it } from 'vitest';
import { openSessionLog } from '@topos/core';
import { dispatchControl } from '@/control.js';
import { openWorkspace, withHost } from '@/../test/support.js';
import { sessionIsEmpty } from '@/session-empty.js';
import { markSessionArchived } from '@/archived-sessions.js';
import { vi } from 'vitest';

describe('复用前核实会话日志', () => {
  it('显式返回空会话事实，远程消息写入后立即拒绝复用', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      const session = await host.createSession('shared', 'w1');
      const request = {
        jsonrpc: '2.0',
        id: 1,
        method: 'session.is-empty',
        params: { workspaceId: 'w1', sessionId: session.sessionId },
      };
      expect(await dispatchControl(host, request)).toMatchObject({ result: { empty: true } });
      const workspace = await host.workspaceOf('w1');
      await openSessionLog({ store: workspace.events, sessionId: session.sessionId }).append([
        { type: 'user.message', text: '远程消息' },
      ]);
      expect(await dispatchControl(host, request)).toMatchObject({ result: { empty: false } });
    });
  });
  it('不存在、错误工作区和不可读日志均不被视为空会话', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      await host.createSession('shared', 'w1');
      expect(await sessionIsEmpty(host, 'w1', 'missing')).toEqual({ empty: false });
      await openWorkspace(host, 'w2');
      expect(await sessionIsEmpty(host, 'w2', 'shared')).toEqual({ empty: false });
      const workspace = await host.workspaceOf('w1');
      const read = vi.spyOn(workspace.events, 'read').mockImplementation(() => {
        throw new Error('unreadable');
      });
      try {
        expect(await sessionIsEmpty(host, 'w1', 'shared')).toEqual({ empty: false });
      } finally {
        read.mockRestore();
      }
    });
  });
  it('历史空会话可复用，但已归档的会话不可复用', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      const workspace = await host.workspaceOf('w1');
      await openSessionLog({ store: workspace.events, sessionId: 'historical' }).append([
        { type: 'session.started', sessionId: 'historical' },
      ]);
      expect(await sessionIsEmpty(host, 'w1', 'historical')).toEqual({ empty: true });
      await markSessionArchived(workspace, 'historical');
      expect(await sessionIsEmpty(host, 'w1', 'historical')).toEqual({ empty: false });
    });
  });
  it.each(['running', 'queued', 'needs-input', 'error'] as const)('排除 %s 会话', async (phase) => {
    await withHost(async (host) => {
      await openWorkspace(host);
      await host.createSession('shared', 'w1');
      host.sessions.get('shared')!.phase = phase;
      expect(await sessionIsEmpty(host, 'w1', 'shared')).toEqual({ empty: false });
    });
  });
  it('空文本用户消息同样意味着已使用', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      await host.createSession('shared', 'w1');
      const workspace = await host.workspaceOf('w1');
      await openSessionLog({ store: workspace.events, sessionId: 'shared' }).append([
        { type: 'user.message', text: '' },
      ]);
      expect(await sessionIsEmpty(host, 'w1', 'shared')).toEqual({ empty: false });
    });
  });
});

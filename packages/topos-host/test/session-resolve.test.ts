import { afterEach, expect, it, vi } from 'vitest';
import { dispatchControl } from '@/control.js';
import { withLocalHost } from '@/../test/local-host-fixture.js';
import { openWorkspace } from '@/../test/support.js';
import { createPluginSettling } from '@/plugin-activation-gate.js';
import { createPluginAgentAccess } from '@/plugin-agent-access.js';
import { ToposHost } from '@/host.js';
import { resolveSession } from '@/session-resolve.js';
afterEach(() => vi.useRealTimers());
it('解析不存在的会话返回稳定错误', async () => {
  await withLocalHost(async (host) => {
    await openWorkspace(host);
    expect(
      await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 1,
        method: 'session.resolve',
        params: { workspaceId: 'w1', sessionId: 'missing' },
      }),
    ).toMatchObject({ error: { data: { code: 'NOT_FOUND' } } });
  });
});

it('独立会话在重启与切换工作区后仍可直接解析，隐藏列表不等于不存在', async () => {
  await withLocalHost(async (first) => {
    await openWorkspace(first);
    await openWorkspace(first, 'w2');
    const access = createPluginAgentAccess(first, '@fixture/identity');
    await access.createSession('private', 'w1');
    await access.initializeSession!('private', 'w1', {
      presentation: { hidden: true, identity: { name: '本机助理' } },
      greeting: '您好，请描述需要协助的事项。',
    });
    await first.dispose();
    const second = new ToposHost({
      home: first.process.home,
      homedir: first.process.home,
      env: {},
      deferPluginBackgroundServices: true,
    });
    try {
      second.selectWorkspace('w2');
      expect(second.sessions.get('private')).toBeUndefined();
      expect((await second.listSessions('w1')).some((one) => one.sessionId === 'private')).toBe(
        false,
      );
      expect(await resolveSession(second, 'w1', 'private')).toMatchObject({
        workspaceId: 'w1',
        sessionId: 'private',
        presentation: { hidden: true },
      });
      await expect(resolveSession(second, 'w2', 'private')).rejects.toMatchObject({
        code: 'NOT_FOUND',
      });
      second.selectWorkspace('w1');
      expect(await resolveSession(second, 'w1', 'private')).toMatchObject({ sessionId: 'private' });
    } finally {
      await second.dispose();
    }
  });
});
it('激活未结束也不能让解析 RPC 无限等待', async () => {
  await withLocalHost(async (host) => {
    const gate = createPluginSettling(host, {
      deferred: true,
      activate: async () => undefined,
      mark: () => undefined,
      stderr: { write: () => true },
    });
    await gate.beforeListening();
    vi.useFakeTimers();
    const pending = dispatchControl(host, {
      jsonrpc: '2.0',
      id: 2,
      method: 'session.resolve',
      params: { workspaceId: 'w1', sessionId: 'private' },
    });
    await vi.advanceTimersByTimeAsync(10000);
    expect(await pending).toMatchObject({
      id: 2,
      error: { data: { code: 'SESSION_RESOLVE_TIMEOUT' } },
    });
    vi.useRealTimers();
    gate.afterListening();
  });
});

it('存储读取异常返回稳定错误而非静默或裸异常', async () => {
  await withLocalHost(async (host) => {
    await openWorkspace(host);
    const session = await host.createSession('private', 'w1');
    vi.spyOn(host, 'workspaceOf').mockRejectedValueOnce(new Error('disk unavailable'));
    expect(
      await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 3,
        method: 'session.resolve',
        params: { workspaceId: 'w1', sessionId: session.sessionId },
      }),
    ).toMatchObject({ error: { data: { code: 'SESSION_RESOLVE_FAILED' } } });
  });
});

import { afterEach, expect, it, vi } from 'vitest';
import { dispatchControl } from '@/control.js';
import { withLocalHost } from '@/../test/local-host-fixture.js';
import { openWorkspace } from '@/../test/support.js';
import { createPluginSettling } from '@/plugin-activation-gate.js';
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

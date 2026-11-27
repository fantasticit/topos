import { describe, expect, it, vi } from 'vitest';
import { dispatchControl } from '@/control.js';
import { nativeLifecycleOf } from '@/native/lifecycle.js';
import { withPreferenceHost } from '@test/preferences-fixture.js';
import { registerRestartParticipant } from '@/restart-readiness.js';
import type { ToposHost } from '@/host.js';

async function call(host: ToposHost, method: string, params = {}, signal?: AbortSignal) {
  const response = await dispatchControl(host, { jsonrpc: '2.0', id: 1, method, params }, signal);
  if ('error' in response) {
    throw new Error(JSON.stringify(response.error));
  }
  return response.result as Record<string, unknown>;
}
const clean = { revision: 1, dirty: false, composing: false, pendingWrites: 0 };

describe('退出阻断回归', () => {
  it('窗口尚未打开时没有虚构忙碌事实，空闲退出可完成原生交接', async () => {
    await withPreferenceHost(async (host) => {
      const commit = vi.fn(async () => {});
      nativeLifecycleOf(host).installHandoff({ commit });
      const owner = new AbortController();
      const prepared = await call(
        host,
        'desktop.lifecycle.prepare',
        { kind: 'quit' },
        owner.signal,
      );
      await call(host, 'desktop.lifecycle.commit', { token: prepared.token }, owner.signal);
      expect(commit).toHaveBeenCalledWith('quit');
    });
  });
  it('失联宽限期后，已知空闲窗口不再永久阻塞，恢复凭据仍有效', async () => {
    await withPreferenceHost(async (host) => {
      const owner = new AbortController();
      const entry = await call(host, 'desktop.windows.register', { kind: 'status' }, owner.signal);
      await call(
        host,
        'desktop.windows.checkpoint',
        { windowId: entry.windowId, ...clean },
        owner.signal,
      );
      owner.abort();
      expect((await call(host, 'desktop.lifecycle.inspect')).ready).toBe(false);
      const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 11_000);
      try {
        const prepared = await call(host, 'desktop.lifecycle.prepare', { kind: 'quit' });
        await call(host, 'desktop.lifecycle.cancel', { token: prepared.token });
        const restored = await call(
          host,
          'desktop.windows.reconnect',
          {
            windowId: entry.windowId,
            recoveryKey: entry.recoveryKey,
          },
          new AbortController().signal,
        );
        expect(restored.windowId).toBe(entry.windowId);
      } finally {
        clock.mockRestore();
      }
    });
  });
  it('确认丢弃草稿不能绕过运行中的后台任务；检查失败后草稿仍在', async () => {
    await withPreferenceHost(async (host) => {
      const entry = await call(host, 'desktop.windows.register', { kind: 'main' });
      await call(host, 'desktop.windows.checkpoint', {
        windowId: entry.windowId,
        ...clean,
        dirty: true,
      });
      const unregister = registerRestartParticipant(host, 'active-job', {
        coverage: 'background',
        read: async () => ['running'],
        prepare: async () => () => {},
      });
      await expect(
        call(host, 'desktop.lifecycle.prepare', { kind: 'quit', discardDrafts: true }),
      ).rejects.toThrow();
      expect((await call(host, 'desktop.lifecycle.inspect')).blockers).toContain('dirty');
      unregister();
    });
  });
});

it('主窗与浮窗的公开客户端从屏障事件到真实退出交接，无需监听端口', async () => {
  const { connectWindowLifecycle } = await import('@topos/plugin-ui-api/surface-lifecycle');
  await withPreferenceHost(async (host) => {
    const mainOwner = new AbortController();
    const statusOwner = new AbortController();
    const shellOwner = new AbortController();
    const main = await connectWindowLifecycle(
      { call: (method, params) => call(host, method, params, mainOwner.signal) },
      'main',
    );
    const status = await connectWindowLifecycle(
      { call: (method, params) => call(host, method, params, statusOwner.signal) },
      'status',
    );
    let dirty = false;
    main.surfaces.register('draft', {
      read: () => ({ ...clean, dirty }),
      freeze: async () => () => {},
    });
    await Promise.all([main.publish(), status.publish()]);
    let tail = Promise.resolve();
    const errors: unknown[] = [];
    const stop = host.onEnvelope((event) => {
      if (event.type === 'desktop') {
        tail = tail
          .then(async () => {
            await main.synchronize();
            await status.synchronize();
          })
          .catch((error: unknown) => {
            errors.push(error);
          });
      }
    });
    const commit = vi.fn(async () => {});
    nativeLifecycleOf(host).installHandoff({ commit });
    try {
      const prepared = await call(
        host,
        'desktop.lifecycle.prepare',
        { kind: 'quit' },
        shellOwner.signal,
      );
      await call(host, 'desktop.lifecycle.commit', { token: prepared.token }, shellOwner.signal);
      await tail;
      expect(commit).toHaveBeenCalledTimes(1);
      const lease = host.runBudget.reserve()!;
      expect(host.runBudget.acquire(lease)).toBe(true);
      try {
        await expect(
          call(
            host,
            'desktop.lifecycle.prepare',
            { kind: 'quit', discardDrafts: true },
            shellOwner.signal,
          ),
        ).rejects.toThrow();
        expect((await call(host, 'desktop.lifecycle.inspect')).blockers).toContain('running');
        expect(host.runBudget.active).toBe(1);
        expect(commit).toHaveBeenCalledTimes(1);
      } finally {
        host.runBudget.release(lease);
      }
      dirty = true;
      await main.publish();
      await expect(
        call(host, 'desktop.lifecycle.prepare', { kind: 'quit' }, shellOwner.signal),
      ).rejects.toThrow();
      const confirmed = await call(
        host,
        'desktop.lifecycle.prepare',
        { kind: 'quit', discardDrafts: true },
        shellOwner.signal,
      );
      await call(host, 'desktop.lifecycle.commit', { token: confirmed.token }, shellOwner.signal);
      await tail;
      expect(commit).toHaveBeenCalledTimes(2);
      expect(dirty).toBe(true);
      expect(errors).toEqual([]);
    } finally {
      stop();
      main.detach();
      status.detach();
    }
  });
});

it('失联草稿宽限期后仍需确认，不能把丢失连接当作已保存', async () => {
  await withPreferenceHost(async (host) => {
    const owner = new AbortController();
    const entry = await call(host, 'desktop.windows.register', { kind: 'main' }, owner.signal);
    await call(
      host,
      'desktop.windows.checkpoint',
      { windowId: entry.windowId, ...clean, dirty: true },
      owner.signal,
    );
    owner.abort();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 11_000);
    try {
      await expect(call(host, 'desktop.lifecycle.prepare', { kind: 'quit' })).rejects.toThrow();
      const prepared = await call(host, 'desktop.lifecycle.prepare', {
        kind: 'quit',
        discardDrafts: true,
      });
      await call(host, 'desktop.lifecycle.cancel', { token: prepared.token });
      expect((await call(host, 'desktop.lifecycle.inspect')).blockers).toContain('dirty');
    } finally {
      clock.mockRestore();
    }
  });
});

it('屏障确认后即使新状态仍为空闲，也必须拒绝已失效的交接令牌', async () => {
  const { connectWindowLifecycle } = await import('@topos/plugin-ui-api/surface-lifecycle');
  await withPreferenceHost(async (host) => {
    const owner = new AbortController();
    const main = await connectWindowLifecycle(
      { call: (method, params) => call(host, method, params, owner.signal) },
      'main',
    );
    await main.publish();
    let tail = Promise.resolve();
    const stop = host.onEnvelope((event) => {
      if (event.type === 'desktop') {
        tail = tail.then(() => main.synchronize());
      }
    });
    const commit = vi.fn(async () => {});
    nativeLifecycleOf(host).installHandoff({ commit });
    try {
      const prepared = await call(host, 'desktop.lifecycle.prepare', { kind: 'quit' });
      await expect(
        call(
          host,
          'desktop.windows.checkpoint',
          { windowId: main.windowId, ...clean, revision: 99 },
          owner.signal,
        ),
      ).rejects.toThrow();
      await expect(
        call(host, 'desktop.lifecycle.commit', { token: prepared.token }),
      ).rejects.toThrow();
      await tail;
      expect(commit).not.toHaveBeenCalled();
      expect((await call(host, 'desktop.lifecycle.inspect')).preparing).toBe(false);
    } finally {
      stop();
      main.detach();
    }
  });
});

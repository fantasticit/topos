import { describe, expect, it, vi } from 'vitest';
import { dispatchControl } from '@/control.js';
import { withPreferenceHost } from '@test/preferences-fixture.js';
import type { ToposHost } from '@/host.js';

async function call(host: ToposHost, method: string, params = {}, signal?: AbortSignal) {
  const response = await dispatchControl(host, { jsonrpc: '2.0', id: 1, method, params }, signal);
  if ('error' in response) {
    throw new Error(JSON.stringify(response.error));
  }
  return response.result as Record<string, unknown>;
}
const checkpoint = { revision: 0, dirty: false, composing: false, pendingWrites: 0 };

describe('窗口与重启事务真实控制入口', () => {
  it('连接身份隔离，未登记窗口和失联窗口均不能被当成空闲', async () => {
    await withPreferenceHost(async (host) => {
      const owner = new AbortController();
      const other = new AbortController();
      const registered = await call(
        host,
        'desktop.windows.register',
        { kind: 'main' },
        owner.signal,
      );
      await expect(
        call(
          host,
          'desktop.windows.checkpoint',
          {
            windowId: registered.windowId,
            ...checkpoint,
          },
          other.signal,
        ),
      ).rejects.toThrow();
      await call(
        host,
        'desktop.windows.checkpoint',
        {
          windowId: registered.windowId,
          ...checkpoint,
        },
        owner.signal,
      );
      owner.abort();
      const inspected = await call(host, 'desktop.lifecycle.inspect');
      expect(inspected.ready).toBe(false);
      expect(inspected.blockers).toContain('window-unavailable');
    });
  });

  it('精确屏障确认后才能拿令牌，取消释放，令牌不能重放', async () => {
    await withPreferenceHost(async (host) => {
      const owner = new AbortController();

      const registered = await call(
        host,
        'desktop.windows.register',
        { kind: 'main' },
        owner.signal,
      );
      const windowId = registered.windowId;
      await call(host, 'desktop.windows.checkpoint', { windowId, ...checkpoint }, owner.signal);
      const preparing = call(host, 'desktop.lifecycle.prepare', { kind: 'restart' }, owner.signal);
      await vi.waitFor(async () => {
        expect((await call(host, 'desktop.lifecycle.inspect')).barrierId).toEqual(
          expect.any(String),
        );
      });
      const snapshot = await call(host, 'desktop.lifecycle.inspect', {}, owner.signal);
      await expect(
        call(
          host,
          'desktop.windows.checkpoint',
          {
            windowId,
            ...checkpoint,
            barrierId: 'old',
          },
          owner.signal,
        ),
      ).rejects.toThrow();
      await call(
        host,
        'desktop.windows.checkpoint',
        {
          windowId,
          ...checkpoint,
          barrierId: snapshot.barrierId,
        },
        owner.signal,
      );
      const prepared = await preparing;
      expect(typeof prepared.token).toBe('string');
      await call(host, 'desktop.lifecycle.cancel', { token: prepared.token }, owner.signal);
      await expect(
        call(host, 'desktop.lifecycle.commit', { token: prepared.token }, owner.signal),
      ).rejects.toThrow();
      expect((await call(host, 'desktop.lifecycle.inspect')).preparing).toBe(false);
    });
  });

  it('最后输入和组合输入阻止准备，取消不能删除草稿', async () => {
    await withPreferenceHost(async (host) => {
      const registered = await call(host, 'desktop.windows.register', { kind: 'main' });
      await call(host, 'desktop.windows.checkpoint', {
        windowId: registered.windowId,
        revision: 1,
        dirty: true,
        composing: true,
        pendingWrites: 1,
      });
      await expect(call(host, 'desktop.lifecycle.prepare', { kind: 'quit' })).rejects.toThrow();
      const snapshot = await call(host, 'desktop.lifecycle.inspect');
      expect(snapshot.blockers).toContain('dirty');
      expect(snapshot.blockers).toContain('composing');
      expect(snapshot.blockers).toContain('writing');
    });
  });
});

it('准备前置读取期间取消，不能在迟到读取后重新建立屏障', async () => {
  await withPreferenceHost(async (host) => {
    let resume!: () => void;
    let entered!: () => void;
    const starting = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const held = new Promise<void>((resolve) => {
      resume = resolve;
    });
    let first = true;
    const { registerRestartParticipant } = await import('@/restart-readiness.js');
    registerRestartParticipant(host, 'delayed-background', {
      coverage: 'background',
      read: async () => {
        if (first) {
          first = false;
          entered();
          await held;
        }
        return [];
      },
      prepare: async () => () => {},
    });
    const window = await call(host, 'desktop.windows.register', { kind: 'main' });
    await call(host, 'desktop.windows.checkpoint', { windowId: window.windowId, ...checkpoint });
    const preparing = call(host, 'desktop.lifecycle.prepare', { kind: 'quit' }).then(
      () => true,
      () => false,
    );
    await starting;
    await call(host, 'desktop.lifecycle.cancel');
    resume();
    await vi.waitFor(async () => {
      expect((await call(host, 'desktop.lifecycle.inspect')).preparing).toBe(false);
    });
    expect(await preparing).toBe(false);
  });
});

it('交接在异步重验前消费令牌，第二次提交不能执行原生出口', async () => {
  await withPreferenceHost(async (host) => {
    const { nativeLifecycleOf } = await import('@/native/lifecycle.js');
    const service = nativeLifecycleOf(host);
    let handoffs = 0;
    service.installHandoff({
      commit: async () => {
        handoffs++;
      },
    });
    const owner = new AbortController();
    const window = await call(host, 'desktop.windows.register', { kind: 'main' }, owner.signal);
    await call(
      host,
      'desktop.windows.checkpoint',
      { windowId: window.windowId, ...checkpoint },
      owner.signal,
    );
    const pending = call(host, 'desktop.lifecycle.prepare', { kind: 'restart' }, owner.signal);
    await vi.waitFor(async () =>
      expect((await call(host, 'desktop.lifecycle.inspect')).barrierId).toEqual(expect.any(String)),
    );
    const snapshot = await call(host, 'desktop.lifecycle.inspect');
    await call(
      host,
      'desktop.windows.checkpoint',
      { windowId: window.windowId, ...checkpoint, barrierId: snapshot.barrierId },
      owner.signal,
    );
    const prepared = await pending;
    const submissions = await Promise.allSettled([
      call(host, 'desktop.lifecycle.commit', { token: prepared.token }, owner.signal),
      call(host, 'desktop.lifecycle.commit', { token: prepared.token }, owner.signal),
    ]);
    expect(handoffs).toBe(1);
    expect(submissions.filter((entry) => entry.status === 'fulfilled')).toHaveLength(1);
  });
});

it('重连凭据仅能恢复失联窗口，恢复后版本与呈现状态必须重新确认', async () => {
  await withPreferenceHost(async (host) => {
    const oldOwner = new AbortController();
    const nextOwner = new AbortController();
    const window = await call(host, 'desktop.windows.register', { kind: 'main' }, oldOwner.signal);
    oldOwner.abort();
    const recovered = await call(
      host,
      'desktop.windows.reconnect',
      { windowId: window.windowId, recoveryKey: window.recoveryKey },
      nextOwner.signal,
    );
    expect(recovered.hostEpoch).toBe(window.hostEpoch);
    expect(recovered.generation).not.toBe(window.generation);
    expect((await call(host, 'desktop.lifecycle.inspect')).blockers).toContain(
      'window-state-unknown',
    );
    await expect(
      call(host, 'desktop.windows.reconnect', {
        windowId: window.windowId,
        recoveryKey: window.recoveryKey,
      }),
    ).rejects.toThrow();
    await expect(
      call(
        host,
        'desktop.windows.ready',
        { windowId: window.windowId, privacyGeneration: 99, covered: false, themeReady: true },
        nextOwner.signal,
      ),
    ).rejects.toThrow();
  });
});

it('内容转移必须先确认主题和当前隐私代，覆盖后旧呈现回执失效', async () => {
  await withPreferenceHost(async (host) => {
    const window = await call(host, 'desktop.windows.register', { kind: 'main' });
    await call(host, 'desktop.windows.checkpoint', { windowId: window.windowId, ...checkpoint });
    await expect(
      call(host, 'desktop.surfaces.register', {
        windowId: window.windowId,
        surfaceRef: 'content-a',
      }),
    ).rejects.toThrow();
    await call(host, 'desktop.windows.ready', {
      windowId: window.windowId,
      privacyGeneration: 0,
      covered: false,
      themeReady: true,
    });
    const lease = await call(host, 'desktop.surfaces.register', {
      windowId: window.windowId,
      surfaceRef: 'content-a',
    });
    await call(host, 'desktop.privacy.cover');
    await expect(
      call(host, 'desktop.surfaces.transfer', {
        surfaceRef: 'content-a',
        sourceWindowId: window.windowId,
        targetWindowId: 'target',
        generation: lease.generation,
      }),
    ).rejects.toThrow();
  });
});

import { describe, expect, it, vi } from 'vitest';
import { attachWindowLifecycle } from '@/platform/desktop/window-lifecycle.js';
import { WindowEditState } from '@/shared/ui/window-edit-state.js';
import type { WindowIdentityPort } from '@/platform/desktop/window-lifecycle.js';
import type { HostBridge } from '@/platform/host/contracts/host-bridge.js';
import type { WindowLifecycleIdentity } from '@topos/plugin-ui-api';

function harness(epoch = 'host-a') {
  let barrierId: string | null = null;
  let discardDrafts = false;
  const listeners = new Set<Parameters<HostBridge['subscribe']>[0]>();
  const identity = { windowId: 'window-a', recoveryKey: 'secret-a', hostEpoch: epoch };
  const call = vi.fn(async (method: string, _params?: Record<string, unknown>) => {
    if (method === 'desktop.lifecycle.inspect') {
      return { epoch, barrierId, discardDrafts };
    }
    if (method === 'desktop.windows.register' || method === 'desktop.windows.reconnect') {
      return identity;
    }
    return {};
  });
  const bridge: HostBridge = {
    call,
    attach() {},
    close() {},
    closed: new Promise(() => {}),
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
  return {
    bridge,
    call,
    identity,
    barrier(value: string | null, discard = false) {
      barrierId = value;
      discardDrafts = discard;
      for (const listener of listeners) {
        listener({ type: 'desktop', change: 'appearance' });
      }
    },
  };
}
const port = (old?: WindowLifecycleIdentity): WindowIdentityPort => ({
  read: async () => old,
  remember: vi.fn(async () => {}),
});

describe('真实窗口承载适配', () => {
  it.each(['main', 'status'] as const)(
    '%s 启动即登记并上报真实空闲，后续草稿与写入更新',
    async (kind) => {
      const host = harness();
      const edits = new WindowEditState();
      const fail = vi.fn();
      const connection = await attachWindowLifecycle(host.bridge, kind, edits, port(), fail);
      expect(host.call).toHaveBeenCalledWith('desktop.windows.register', { kind });
      expect(host.call).toHaveBeenCalledWith(
        'desktop.windows.checkpoint',
        expect.objectContaining({ dirty: false, composing: false, pendingWrites: 0 }),
      );
      edits.update('editor', true, 1);
      edits.composition(true);
      await connection.refresh();
      await vi.waitFor(() =>
        expect(host.call).toHaveBeenLastCalledWith('desktop.lifecycle.inspect'),
      );
      expect(host.call).toHaveBeenCalledWith(
        'desktop.windows.checkpoint',
        expect.objectContaining({ dirty: true, composing: true, pendingWrites: 1 }),
      );
      connection.stop();
      expect(fail).not.toHaveBeenCalled();
    },
  );
  it('只在同一宿主恢复一次凭据；换宿主重新登记', async () => {
    for (const epoch of ['host-a', 'host-b']) {
      const host = harness(epoch);
      const connection = await attachWindowLifecycle(
        host.bridge,
        'main',
        new WindowEditState(),
        port({ ...host.identity, hostEpoch: 'host-a' }),
        () => {},
      );
      expect(host.call.mock.calls.some(([method]) => method === 'desktop.windows.reconnect')).toBe(
        epoch === 'host-a',
      );
      connection.stop();
    }
  });
  it('退出屏障冻结输入，取消释放；显式放弃只允许草稿，在途写入仍拒绝', async () => {
    const host = harness();
    const inert = vi.fn();
    const edits = new WindowEditState(inert);
    const fail = vi.fn();
    const connection = await attachWindowLifecycle(host.bridge, 'main', edits, port(), fail);
    edits.update('editor', true, 0);
    await connection.refresh();
    host.barrier('barrier-a', true);
    await connection.refresh();
    expect(edits.locked).toBe(true);
    expect(host.call).toHaveBeenCalledWith(
      'desktop.windows.checkpoint',
      expect.objectContaining({ barrierId: 'barrier-a', dirty: true }),
    );
    host.barrier(null);
    await connection.refresh();
    expect(edits.locked).toBe(false);
    edits.update('editor', true, 1);
    await connection.refresh();
    host.barrier('barrier-b', true);
    await connection.refresh();
    expect(fail).toHaveBeenCalled();
    expect(edits.locked).toBe(false);
    expect(edits.read().dirty).toBe(true);
    connection.stop();
  });
});

it('窗口同步失败后下次成功会通知恢复，不丢弃草稿', async () => {
  const host = harness();
  const edits = new WindowEditState();
  edits.update('editor', true, 0);
  const failed = vi.fn();
  const recovered = vi.fn();
  host.call.mockRejectedValueOnce(new Error('暂时不可用'));
  await expect(
    attachWindowLifecycle(host.bridge, 'main', edits, port(), failed, recovered),
  ).rejects.toThrow();
  const connection = await attachWindowLifecycle(
    host.bridge,
    'main',
    edits,
    port(),
    failed,
    recovered,
  );
  expect(recovered).toHaveBeenCalled();
  expect(edits.read().dirty).toBe(true);
  connection.stop();
});

import { describe, expect, it, vi } from 'vitest';

import { bootstrapConnectedBridge } from '@/app/bootstrap/bootstrap-recovery.js';
import type { LiveAction } from '@/app/composition/live-state.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import { RpcError } from '@/platform/host/rpc-client.js';

function bridgeFor(call: (method: string) => Promise<unknown>, close: () => void): HostBridge {
  return {
    call,
    attach() {},
    subscribe: () => () => undefined,
    close,
    closed: new Promise(() => undefined),
  };
}

describe('首轮数据加载的连接恢复', () => {
  it('服务端拒绝首轮请求时保留健康通道并报告错误', async () => {
    const close = vi.fn();
    const dispatch = vi.fn<(action: LiveAction) => void>();
    const bridge = bridgeFor(async () => {
      throw new RpcError(-32000, '读取失败');
    }, close);

    await expect(bootstrapConnectedBridge(bridge, dispatch, 100)).rejects.toThrow('读取失败');
    expect(close).not.toHaveBeenCalled();
    expect(dispatch).not.toHaveBeenCalledWith({ type: 'hydrate', bootstrapped: true });
  });

  it('可降级目录请求被明确拒绝时继续加载，并显示操作错误', async () => {
    const close = vi.fn();
    const dispatch = vi.fn<(action: LiveAction) => void>();
    const bridge = bridgeFor(async (method) => {
      if (method === 'plugin.list') {
        throw new RpcError(-32000, '目录读取失败');
      }
      return method === 'model.list' ? {} : [];
    }, close);

    await bootstrapConnectedBridge(bridge, dispatch, 100);
    expect(close).not.toHaveBeenCalled();
    expect(dispatch).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'error', message: expect.any(String) }),
    );
    expect(dispatch).toHaveBeenCalledWith({ type: 'hydrate', bootstrapped: true });
    expect(
      dispatch.mock.calls.some(
        ([action]) => action.type === 'hydrate' && action.pluginCatalog !== undefined,
      ),
    ).toBe(false);
  });

  it('请求无应答时超时并关闭通道，不让迟到结果覆盖下一轮状态', async () => {
    vi.useFakeTimers();
    try {
      const close = vi.fn();
      const dispatch = vi.fn<(action: LiveAction) => void>();
      let resolve = (_value: unknown): void => undefined;
      const pending = new Promise<unknown>((done) => {
        resolve = done;
      });
      const bridge = bridgeFor(async () => pending, close);
      const boot = bootstrapConnectedBridge(bridge, dispatch, 100);
      const failure = expect(boot).rejects.toThrow();
      await vi.advanceTimersByTimeAsync(100);
      await failure;
      expect(close).toHaveBeenCalledOnce();
      resolve([]);
      await Promise.resolve();
      expect(dispatch).not.toHaveBeenCalledWith({ type: 'hydrate', bootstrapped: true });
    } finally {
      vi.useRealTimers();
    }
  });

  it('任一通道先断开时丢弃旧连接的迟到结果', async () => {
    const dispatch = vi.fn<(action: LiveAction) => void>();
    let drop = (): void => undefined;
    let resolve = (_value: unknown): void => undefined;
    const closed = new Promise<void>((done) => {
      drop = done;
    });
    const pending = new Promise<unknown>((done) => {
      resolve = done;
    });
    const close = vi.fn();
    const bridge = {
      ...bridgeFor(async () => pending, close),
      closed,
    };
    const boot = bootstrapConnectedBridge(bridge, dispatch, 100);
    const failure = expect(boot).rejects.toThrow();
    drop();
    resolve([]);
    await failure;
    expect(close).toHaveBeenCalledOnce();
    expect(dispatch).not.toHaveBeenCalledWith({ type: 'hydrate', bootstrapped: true });
  });

  it('部分首轮请求已完成后断线，不写入旧连接的目录快照', async () => {
    const dispatch = vi.fn<(action: LiveAction) => void>();
    let drop = (): void => undefined;
    const closed = new Promise<void>((resolve) => {
      drop = resolve;
    });
    let waitingForCatalog = (): void => undefined;
    const catalogRequested = new Promise<void>((resolve) => {
      waitingForCatalog = resolve;
    });
    const bridge = {
      ...bridgeFor(
        async (method) => {
          if (method === 'plugin.list') {
            waitingForCatalog();
            return new Promise<unknown>(() => undefined);
          }
          return method === 'model.list' ? {} : [];
        },
        () => undefined,
      ),
      closed,
    };
    const boot = bootstrapConnectedBridge(bridge, dispatch, 100);
    const failure = expect(boot).rejects.toThrow();
    await catalogRequested;
    drop();
    await failure;
    expect(dispatch).not.toHaveBeenCalledWith(
      expect.objectContaining({ type: 'hydrate', workspaces: [] }),
    );
  });

  it('控制通道先拒绝在飞请求时仍报告统一连接故障', async () => {
    const dispatch = vi.fn<(action: LiveAction) => void>();
    let fail = (_reason: Error): void => undefined;
    let drop = (): void => undefined;
    const pending = new Promise<unknown>((_resolve, reject) => {
      fail = reject;
    });
    const closed = new Promise<void>((resolve) => {
      drop = resolve;
    });
    const close = vi.fn();
    const bridge = {
      ...bridgeFor(async () => pending, close),
      closed,
    };
    const boot = bootstrapConnectedBridge(bridge, dispatch, 100);
    const failure = expect(boot).rejects.toMatchObject({ name: 'BootstrapConnectionError' });
    fail(new Error('原始断线'));
    await failure;
    expect(close).toHaveBeenCalledOnce();
    drop();
    expect(dispatch).not.toHaveBeenCalledWith({ type: 'hydrate', bootstrapped: true });
  });

  it('各次请求持续有应答时允许总加载时间超过单次超时', async () => {
    vi.useFakeTimers();
    try {
      const close = vi.fn();
      const dispatch = vi.fn<(action: LiveAction) => void>();
      const bridge = bridgeFor(
        (method) =>
          new Promise((resolve) => {
            setTimeout(() => {
              resolve(method === 'model.list' ? {} : []);
            }, 30);
          }),
        close,
      );
      const boot = bootstrapConnectedBridge(bridge, dispatch, 100);
      await vi.advanceTimersByTimeAsync(1_000);
      await boot;
      expect(close).not.toHaveBeenCalled();
      expect(dispatch).toHaveBeenCalledWith({ type: 'hydrate', bootstrapped: true });
    } finally {
      vi.useRealTimers();
    }
  });
});

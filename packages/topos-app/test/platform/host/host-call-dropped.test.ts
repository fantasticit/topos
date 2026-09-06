/**
 * 连接死了之后的调用**必须失败**，不许永远悬着。
 *
 * 实测过的事故：sidecar 崩了（`@topos/core` 的构建产物半成品，import 期 SyntaxError），
 * 浏览器 `WebSocket.send` 在 CLOSED 状态下**不抛也不报**，帧被静默丢弃。于是
 * `bridge.call('desktop.skin.save')` 的 promise 永不 settle，上层那句
 * `.catch(() => undefined)` 连一个 rejection 都等不到——用户传了主题图、界面上立刻
 * 生效了，刷新之后全没了，而全链路一句错都没有。
 */
import { describe, expect, it } from 'vitest';

import { openHostBridge, type SocketLike } from '@/platform/host/host-bridge.js';
import { createRpcClient } from '@/platform/host/rpc-client.js';

describe('连接断开时的调用', () => {
  it('在飞的调用立刻失败，此后的调用连都不发', async () => {
    const sent: string[] = [];
    const client = createRpcClient({
      send: (text) => {
        sent.push(text);
      },
      bind: () => undefined,
    });
    const flying = client.call('desktop.skin.save');
    client.fail(new Error('宿主通道已断开。'));
    await expect(flying).rejects.toThrow(/断开/);
    await expect(client.call('desktop.skin.save')).rejects.toThrow(/断开/);
    expect(sent).toHaveLength(1);
  });

  it('控制面 close 之后 bridge.call 不再悬着', async () => {
    const bridge = await openHostBridge({ port: 9, mintTicket: async () => 'ticket' }, MuteSocket);
    const flying = bridge.call('desktop.skin.save');
    MuteSocket.opened.get('control')?.fire('close');
    await expect(flying).rejects.toThrow(/断开/);
  });

  it('控制面 error 同样算断开', async () => {
    const bridge = await openHostBridge({ port: 9, mintTicket: async () => 'ticket' }, MuteSocket);
    const flying = bridge.call('desktop.skin.save');
    MuteSocket.opened.get('control')?.fire('error');
    await expect(flying).rejects.toThrow(/断开/);
  });
});

/** 握手成功但**从不回应**的通道：正是 sidecar 死掉后浏览器那一侧看到的形态。 */
class MuteSocket implements SocketLike {
  static readonly opened = new Map<string, MuteSocket>();
  private readonly handlers: Record<string, Array<(event: { data?: unknown }) => void>> = {
    open: [],
    message: [],
    error: [],
    close: [],
  };
  constructor(url: string) {
    MuteSocket.opened.set(url.includes('/control') ? 'control' : 'agent', this);
    queueMicrotask(() => {
      this.fire('open');
    });
  }
  addEventListener(type: string, listener: (event: { data?: unknown }) => void): void {
    (this.handlers[type] ?? []).push(listener);
  }
  send(): void {
    return undefined;
  }
  close(): void {
    this.fire('close');
  }
  fire(type: string, event: { data?: unknown } = {}): void {
    for (const listener of this.handlers[type] ?? []) {
      listener(event);
    }
  }
}

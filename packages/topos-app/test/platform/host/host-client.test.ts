import { describe, expect, it } from 'vitest';

import { agentUrl, controlUrl, readHostEndpoint } from '@/platform/host/host-endpoint.js';
import { RpcError, createRpcClient } from '@/platform/host/rpc-client.js';

describe('宿主端点', () => {
  it('缺端口就不连', () => {
    expect(readHostEndpoint({})).toBeUndefined();
    expect(readHostEndpoint({ __TOPOS_PORT: 0 })).toBeUndefined();
  });

  /**
   * **端口够了。** 凭证不再是端点的一部分：页面上没有长期令牌，票据在连接的
   * 那一刻现换（见 `host-ticket.test.ts`）。
   */
  it('有端口就给得出端点，地址按票据拼', () => {
    const endpoint = readHostEndpoint({ __TOPOS_PORT: 9 });
    expect([
      endpoint?.port,
      controlUrl(endpoint!, 'abc'),
      agentUrl(endpoint!, 'abc').includes('/agent'),
    ]).toEqual([9, 'ws://127.0.0.1:9/control?token=abc', true]);
  });
});

describe('JSON-RPC 客户端', () => {
  it('按 id 匹配结果，错误码拒绝', async () => {
    let emit: (text: string) => void = () => undefined;
    const sent: string[] = [];
    const client = createRpcClient({
      send: (text) => {
        sent.push(text);
      },
      bind: (onMessage) => {
        emit = onMessage;
      },
    });
    const pending = client.call('workspace.list');
    emit('not-json');
    emit('null');
    emit(JSON.stringify({ jsonrpc: '2.0', id: 99, result: 'stale' }));
    const request = JSON.parse(sent[0] ?? '{}') as { id: number };
    emit(JSON.stringify({ jsonrpc: '2.0', id: request.id, result: [{ id: 'w1' }] }));
    expect(await pending).toEqual([{ id: 'w1' }]);
    const failed = client.call('nope', { x: 1 });
    const second = JSON.parse(sent[1] ?? '{}') as { id: number; params: unknown };
    emit(
      JSON.stringify({ jsonrpc: '2.0', id: second.id, error: { code: -32601, message: '未知' } }),
    );
    await expect(failed).rejects.toBeInstanceOf(RpcError);
    expect(second.params).toEqual({ x: 1 });
  });
});

class ImmediateSocket {
  readonly url: string;
  private readonly handlers: Record<string, Array<(event: { data?: unknown }) => void>> = {
    open: [],
    message: [],
    error: [],
    close: [],
  };
  constructor(url: string) {
    this.url = url;
    queueMicrotask(() => {
      this.fire('open');
    });
  }
  addEventListener(type: string, listener: (event: { data?: unknown }) => void): void {
    (this.handlers[type] ?? []).push(listener);
  }
  send(text: string): void {
    const request = JSON.parse(text) as { id?: number; type?: string; method?: string };
    if (typeof request.id === 'number') {
      queueMicrotask(() => {
        this.fire('message', {
          data: JSON.stringify({ jsonrpc: '2.0', id: request.id, result: [] }),
        });
      });
    }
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

/** 一个换得出票的端点。票的内容在这一组用例里不重要，能换到就行。 */
function endpointWithTicket(): { port: number; mintTicket: () => Promise<string> } {
  return { port: 9, mintTicket: async () => 'ticket' };
}

describe('打开宿主桥', () => {
  it('控制面 call 在双通道打开后可用', async () => {
    const { openHostBridge } = await import('@/platform/host/host-bridge.js');
    const bridge = await openHostBridge(endpointWithTicket(), ImmediateSocket);
    const listed = await bridge.call('workspace.list');
    expect(listed).toEqual([]);
    const seen: string[] = [];
    bridge.subscribe((envelope) => {
      seen.push(envelope.type);
    });
    bridge.attach('s1');
    bridge.close();
    expect([seen, bridge.previewOrigin]).toEqual([[], 'http://127.0.0.1:9']);
  });

  /**
   * **断的是结构，不是措辞**（`control/rules/user-facing-copy.md`）：这条 rejection 的 message
   * 会原样落到用户眼前，因此它必须非空、且不含任何内部标识。
   *
   * 这条用例的上一版断的是 `toThrow(/宿主通道/)`——把"宿主"这个代码里的词钉成了
   * 面向用户的合约，一次正常的措辞改进会让它红，而真正泄漏标识时它反而是绿的。
   *
   * **文案那部分只测得动这么多，剩下的靠码**：`opened()` 的两条失败路径给用户的是
   * 同一句话，仅凭 message 分不出这一次走的是哪条——一份只接了 `close`、把 `error`
   * 漏掉的实现照样过得去。区分力落在下一条上。
   */
  it('握手阶段收到 close 视为打开失败，且失败原因说得出话、不含内部标识', async () => {
    const { openHostBridge } = await import('@/platform/host/host-bridge.js');
    const failure = await openHostBridge(endpointWithTicket(), ClosingSocket).catch(
      (e: unknown) => e,
    );

    expect(failure).toBeInstanceOf(Error);
    const message = (failure as Error).message;
    expect(message).not.toBe('');
    for (const id of ['宿主', 'host', 'sidecar', 'socket', 'WebSocket']) {
      expect(message).not.toContain(id);
    }
  });

  /**
   * **两条失败路径各自报得出是哪一条。**
   *
   * 文案共用一句是刻意的（对用户而言"连不上"就是连不上），因此**码是唯一分得开
   * 两条路的东西**。断它，`opened()` 里少接一个监听、或者两条接反，都当场红。
   */
  it('握手的两条失败路径各带自己的码——close 与 error 分得开', async () => {
    const { openHostBridge, BRIDGE_OPEN_CLOSED, BRIDGE_OPEN_ERRORED } =
      await import('@/platform/host/host-bridge.js');
    const byClose = await openHostBridge(endpointWithTicket(), ClosingSocket).catch(
      (e: unknown) => e,
    );
    const byError = await openHostBridge(endpointWithTicket(), ErroringSocket).catch(
      (e: unknown) => e,
    );

    expect((byClose as { code?: string }).code).toBe(BRIDGE_OPEN_CLOSED);
    expect((byError as { code?: string }).code).toBe(BRIDGE_OPEN_ERRORED);
  });
});

class ClosingSocket {
  readonly url: string;
  private readonly handlers: Record<string, Array<(event: { data?: unknown }) => void>> = {
    open: [],
    message: [],
    error: [],
    close: [],
  };
  /** 握手时先发哪一种。子类改这一个字段就换了一条失败路径。 */
  protected readonly failWith: 'close' | 'error' = 'close';
  constructor(url: string) {
    this.url = url;
    queueMicrotask(() => {
      this.fire(this.failWith);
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

/** 握手时发 `error` 而不是 `close`——`opened()` 的另一条失败路径。 */
class ErroringSocket extends ClosingSocket {
  protected override readonly failWith = 'error' as const;
}

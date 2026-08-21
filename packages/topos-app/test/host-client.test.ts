import { describe, expect, it } from 'vitest';

import { agentUrl, controlUrl, readHostEndpoint } from '@/host-endpoint.js';
import { createRpcClient, RpcError } from '@/rpc-client.js';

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
    const { openHostBridge } = await import('@/host-bridge.js');
    const bridge = await openHostBridge(endpointWithTicket(), ImmediateSocket);
    const listed = await bridge.call('workspace.list');
    expect(listed).toEqual([]);
    const seen: string[] = [];
    bridge.subscribe((envelope) => {
      seen.push(envelope.type);
    });
    bridge.attach('s1');
    bridge.close();
    expect(seen).toEqual([]);
  });

  it('握手阶段收到 close 视为打开失败', async () => {
    const { openHostBridge } = await import('@/host-bridge.js');
    await expect(openHostBridge(endpointWithTicket(), ClosingSocket)).rejects.toThrow(/宿主通道/);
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
  constructor(url: string) {
    this.url = url;
    queueMicrotask(() => {
      this.fire('close');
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

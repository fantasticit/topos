export interface RpcTransport {
  send(text: string): void;
  bind(onMessage: (text: string) => void): void;
}

export class RpcError extends Error {
  readonly code: number;
  readonly data: unknown;
  constructor(code: number, message: string, data?: unknown) {
    super(message);
    this.code = code;
    this.data = data;
  }
}

export interface RpcClient {
  call(method: string, params?: Record<string, unknown>): Promise<unknown>;
  /**
   * 通道没了：**在飞的调用立刻失败，此后的调用也立刻失败**。
   *
   * 为什么这条必须存在：浏览器 `WebSocket.send` 在 CLOSED 状态下不抛也不报，
   * 帧被静默丢弃。没有这个出口，每一个 `call` 的 promise 都会永远悬着——上层
   * 那些 `.catch(...)` 一个都等不到，写操作静默丢失（实测：主题图刷新即消失）。
   */
  fail(reason: unknown): void;
}

export function createRpcClient(transport: RpcTransport): RpcClient {
  let nextId = 1;
  let failure: { reason: unknown } | undefined;
  const pending = new Map<
    number,
    { resolve: (value: unknown) => void; reject: (error: unknown) => void }
  >();
  transport.bind((text) => {
    let body: unknown;
    try {
      body = JSON.parse(text) as unknown;
    } catch {
      return;
    }
    if (typeof body !== 'object' || body === null) {
      return;
    }
    const row = body as {
      id?: unknown;
      result?: unknown;
      error?: { code?: number; message?: string; data?: unknown };
    };
    if (typeof row.id !== 'number') {
      return;
    }
    const wait = pending.get(row.id);
    if (wait === undefined) {
      return;
    }
    pending.delete(row.id);
    if (row.error !== undefined) {
      wait.reject(
        new RpcError(row.error.code ?? -32000, row.error.message ?? 'rpc', row.error.data),
      );
      return;
    }
    wait.resolve(row.result);
  });
  return {
    fail(reason) {
      failure = { reason };
      const waiting = [...pending.values()];
      pending.clear();
      for (const wait of waiting) {
        wait.reject(reason);
      }
    },
    call(method, params) {
      if (failure !== undefined) {
        return Promise.reject(failure.reason);
      }
      const id = nextId;
      nextId += 1;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        const request =
          params === undefined
            ? { jsonrpc: '2.0', id, method }
            : { jsonrpc: '2.0', id, method, params };
        transport.send(JSON.stringify(request));
      });
    },
  };
}

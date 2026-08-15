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
}

export function createRpcClient(transport: RpcTransport): RpcClient {
  let nextId = 1;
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
    call(method, params) {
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

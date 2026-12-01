import type { DuplexProcess } from '../ports.js';
import { record } from './shared.js';

interface Pending {
  resolve(value: Record<string, unknown>): void;
  reject(error: Error): void;
  timer: ReturnType<typeof setTimeout>;
}

export class JsonRpc {
  public child: DuplexProcess | undefined;
  private nextId = 0;
  private readonly pending = new Map<number, Pending>();
  public constructor(
    private readonly notify: (method: string, params: Record<string, unknown>) => void,
  ) {}

  public receive(raw: unknown): void {
    const value = record(raw);
    if (typeof value.method === 'string') {
      if (value.id !== undefined) {
        // 外部请求不得绕过任务级授权边界，也不得挂起等待无人处理的内部审批。
        void this.child
          ?.write(
            `${JSON.stringify({
              id: value.id,
              error: { code: -32601, message: '当前执行方式不支持交互请求。' },
            })}\n`,
          )
          .catch(() => undefined);
      } else {
        this.notify(value.method, record(value.params));
      }
      return;
    }
    const pending = typeof value.id === 'number' ? this.pending.get(value.id) : undefined;
    if (pending === undefined) {
      return;
    }
    this.pending.delete(value.id as number);
    clearTimeout(pending.timer);
    if (value.error !== undefined) {
      // 数字码另挂一格，调用方按码判断，不必从文案里猜。
      const rpcCode = record(value.error).code;
      pending.reject(
        Object.assign(new Error(JSON.stringify(value.error)), {
          ...(typeof rpcCode === 'number' ? { rpcCode } : {}),
        }),
      );
    } else {
      pending.resolve(record(value.result));
    }
  }

  public request(
    method: string,
    params: Record<string, unknown>,
    timeoutMs = 30_000,
  ): Promise<Record<string, unknown>> {
    const child = this.child;
    if (child === undefined) {
      return Promise.reject(new Error('外部程序未启动。'));
    }
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`外部程序响应超时：${method}`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      void child.write(`${JSON.stringify({ id, method, params })}\n`).catch((error: unknown) => {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(error);
      });
    });
  }

  public async notification(method: string): Promise<void> {
    await this.child?.write(`${JSON.stringify({ method })}\n`);
  }

  public close(error: Error): void {
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(error);
    }
    this.pending.clear();
  }
}

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DuplexProcess } from '@/ports.js';
import { JsonRpc } from '@/providers/json-rpc.js';

function fakeChild(write: (data: string) => Promise<void> = async () => {}) {
  const written: string[] = [];
  const child: DuplexProcess = {
    exited: new Promise(() => undefined),
    async write(data) {
      written.push(data);
      await write(data);
    },
    end() {},
    async stop() {},
  };
  return { child, written, sent: () => written.map((line) => JSON.parse(line) as unknown) };
}

afterEach(() => {
  vi.useRealTimers();
});

/**
 * Codex 那条路整个走这一层。它坏了三家里只有一家不工作，而错误形态是「卡住不动」
 * ——最难查的那一种。
 */
describe('外部程序 JSON-RPC 传输', () => {
  it('请求带上自增标识并按行发出，响应按标识对号入座', async () => {
    const rpc = new JsonRpc(() => undefined);
    const { child, written, sent } = fakeChild();
    rpc.child = child;

    const first = rpc.request('initialize', { clientInfo: { name: 'topos' } });
    const second = rpc.request('account/read', { refreshToken: false });
    expect(sent()).toEqual([
      { id: 1, method: 'initialize', params: { clientInfo: { name: 'topos' } } },
      { id: 2, method: 'account/read', params: { refreshToken: false } },
    ]);
    expect(written.every((line) => line.endsWith('\n'))).toBe(true);

    // 先答第二条：串行假设一旦成立，乱序响应就会把结果配错人。
    rpc.receive({ id: 2, result: { account: null } });
    rpc.receive({ id: 1, result: { userAgent: 'codex' } });

    await expect(second).resolves.toEqual({ account: null });
    await expect(first).resolves.toEqual({ userAgent: 'codex' });
  });

  it('响应体不是对象时交回空记录，而不是把原值透给调用方', async () => {
    const rpc = new JsonRpc(() => undefined);
    rpc.child = fakeChild().child;

    const pending = rpc.request('initialize', {});
    rpc.receive({ id: 1, result: 'ok' });

    await expect(pending).resolves.toEqual({});
  });

  it('错误响应带着原始错误对象抛出，不当成成功', async () => {
    const rpc = new JsonRpc(() => undefined);
    rpc.child = fakeChild().child;

    const pending = rpc.request('account/read', {});
    rpc.receive({ id: 1, error: { code: -32000, message: 'boom' } });

    await expect(pending).rejects.toThrow(JSON.stringify({ code: -32000, message: 'boom' }));
  });

  it('外部程序反过来发请求时当场回绝，不挂起等一个没人处理的审批', async () => {
    const notified: string[] = [];
    const rpc = new JsonRpc((method) => notified.push(method));
    const { child, sent } = fakeChild();
    rpc.child = child;

    rpc.receive({ id: 'ext-1', method: 'applyPatchApproval', params: { path: '/etc/hosts' } });

    expect(sent()).toEqual([{ id: 'ext-1', error: { code: -32601, message: expect.any(String) } }]);
    // 回绝了就不能同时把它当通知交给上层，否则一次请求被处理两遍。
    expect(notified).toEqual([]);
  });

  it('通知交给上层，参数不是对象时归一成空记录', () => {
    const seen: { method: string; params: Record<string, unknown> }[] = [];
    const rpc = new JsonRpc((method, params) => seen.push({ method, params }));
    rpc.child = fakeChild().child;

    rpc.receive({ method: 'codex/event', params: { type: 'agent_message' } });
    rpc.receive({ method: 'codex/event', params: 'not-an-object' });

    expect(seen).toEqual([
      { method: 'codex/event', params: { type: 'agent_message' } },
      { method: 'codex/event', params: {} },
    ]);
  });

  it('无人认领的响应被丢弃，不影响仍在等待的请求', async () => {
    const rpc = new JsonRpc(() => undefined);
    rpc.child = fakeChild().child;
    const pending = rpc.request('initialize', {});

    rpc.receive({ id: 99, result: { stray: true } });
    rpc.receive({ id: 'not-a-number', result: { stray: true } });
    rpc.receive(null);
    rpc.receive({ id: 1, result: { ok: true } });

    await expect(pending).resolves.toEqual({ ok: true });
  });

  it('外部程序还没起来就发请求时立刻失败，不入队等一个不存在的进程', async () => {
    const rpc = new JsonRpc(() => undefined);

    await expect(rpc.request('initialize', {})).rejects.toThrow();
  });

  /**
   * **超时之后这条连接还得能用。**
   *
   * 一次握手超时不该把整条传输带走——Codex 那条路上后面还有 `initialized` 与
   * `account/read` 要发。失败要说得出是哪一个方法超时的，否则日志里只有一句
   * 「超时」，查不出卡在握手的哪一步。
   *
   * 变异自检记一笔：把超时回调里的 `this.pending.delete(id)` 删掉，本条**杀不死**。
   * 那一行防的是待办表随超时次数增长（内存），而待办表是私有的、对已结算的 promise
   * 再 resolve 一次也是静默空操作——**这条泄漏在这一层没有可观测后果**。
   * 与其加一条断言不出东西的 `not.toThrow` 占位，不如把断言留在真正有区分力的
   * 「谁超时了」与「超时后还能继续用」这两件事上，并如实记下没守住的那一格。
   */
  it('超时按方法报错，且这条连接随后照常收发', async () => {
    vi.useFakeTimers();
    const rpc = new JsonRpc(() => undefined);
    const { child, sent } = fakeChild();
    rpc.child = child;

    const timedOut = rpc.request('account/read', {}, 5_000);
    const settled = expect(timedOut).rejects.toThrow('account/read');
    await vi.advanceTimersByTimeAsync(5_000);
    await settled;

    const next = rpc.request('thread/start', { cwd: '/repo' }, 5_000);
    expect(sent().at(-1)).toEqual({ id: 2, method: 'thread/start', params: { cwd: '/repo' } });
    rpc.receive({ id: 2, result: { thread: { id: 'thread-1' } } });

    await expect(next).resolves.toEqual({ thread: { id: 'thread-1' } });
  });

  it('写入失败当场回传原因并撤掉超时，不留一个到点才炸的计时器', async () => {
    vi.useFakeTimers();
    const rpc = new JsonRpc(() => undefined);
    const failure = new Error('输入管道已关闭');
    rpc.child = fakeChild(() => Promise.reject(failure)).child;

    await expect(rpc.request('initialize', {}, 5_000)).rejects.toBe(failure);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('关闭时把所有在途请求一次性判失败，并清空待办', async () => {
    vi.useFakeTimers();
    const rpc = new JsonRpc(() => undefined);
    rpc.child = fakeChild().child;
    const first = rpc.request('initialize', {}, 5_000);
    const second = rpc.request('account/read', {}, 5_000);
    const reason = new Error('外部程序已退出。');

    rpc.close(reason);

    await expect(first).rejects.toBe(reason);
    await expect(second).rejects.toBe(reason);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('通知不带标识发出；进程不在时静默跳过而不是抛', async () => {
    const rpc = new JsonRpc(() => undefined);
    await expect(rpc.notification('initialized')).resolves.toBe(undefined);

    const { child, sent } = fakeChild();
    rpc.child = child;
    await rpc.notification('initialized');

    expect(sent()).toEqual([{ method: 'initialized' }]);
  });
});

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createProcessContext } from '@topos/core';
import type { PluginControlContext, ProcessExit } from '@topos/plugin-node-api';
import { createTerminalControl } from '@/control.js';
const homes: string[] = [];
afterEach(async () => {
  await Promise.all(homes.splice(0).map((p) => rm(p, { recursive: true, force: true })));
});
async function fixture() {
  const home = await mkdtemp(path.join(tmpdir(), 'topos-terminal-'));
  homes.push(home);
  let finish!: (exit: ProcessExit) => void;
  const exited = new Promise<ProcessExit>((resolve) => {
    finish = resolve;
  });
  const write = vi.fn(async () => undefined);
  const resize = vi.fn();
  const launch = vi.fn(async () => ({
    exited,
    write,
    resize,
    end() {},
    stop: async () => finish({ code: 137 }),
  }));
  const close = vi.fn(async () => undefined);
  const context: PluginControlContext = {
    home,
    userId: 'local',
    environment: { PATH: process.env.PATH ?? '' },
    runtime: createProcessContext({ home }),
    sessions: {
      exists: async () => true,
      list: async () => [],
      create: async () => undefined,
      phase: () => 'idle',
    },
    processTasks: {
      open: async () => ({
        processes: { workspaceCwd: { kind: 'workspace' } as never, launch },
        close,
      }),
    },
  };
  return { context, write, resize, launch, close, finish, control: createTerminalControl() };
}
describe('终端公开控制入口', () => {
  it('同请求只启动一次、旧代拒绝输入、关闭回收附件', async () => {
    const f = await fixture();
    const params = { workspaceId: 'w', sessionId: 's', requestId: 'r', columns: 80, rows: 24 };
    const opened = (await f.control.handle(f.context, 'terminal.open', params)) as {
      id: string;
      generation: string;
    };
    await f.control.handle(f.context, 'terminal.open', params);
    expect(f.launch).toHaveBeenCalledTimes(1);
    await expect(
      f.control.handle(f.context, 'terminal.write', {
        ...params,
        ...opened,
        generation: 'old',
        text: 'x',
      }),
    ).rejects.toMatchObject({ code: 'STALE_GENERATION' });
    expect(f.write).not.toHaveBeenCalled();
    await f.control.handle(f.context, 'terminal.write', { ...params, ...opened, text: '中文' });
    expect(f.write).toHaveBeenCalledWith('中文');
    await f.control.handle(f.context, 'terminal.close', { ...params, ...opened });
    expect(f.close).toHaveBeenCalledOnce();
  });
  it('任务不存在时不打开执行附件', async () => {
    const f = await fixture();
    const open = vi.fn();
    await expect(
      f.control.handle(
        {
          ...f.context,
          sessions: { ...f.context.sessions!, exists: async () => false },
          processTasks: { open },
        },
        'terminal.open',
        { workspaceId: 'w', sessionId: 's', requestId: 'r', columns: 80, rows: 24 },
      ),
    ).rejects.toThrow();
    expect(open).not.toHaveBeenCalled();
  });
});

it('关闭返回前等待退出事实落盘', async () => {
  const f = await fixture();
  const params = { workspaceId: 'w', sessionId: 's', requestId: 'r', columns: 80, rows: 24 };
  const opened = (await f.control.handle(f.context, 'terminal.open', params)) as Record<
    string,
    unknown
  >;
  const docs = f.context.runtime!.docs;
  const write = docs.write.bind(docs);
  let release!: () => void;
  let started!: () => void;
  const blocked = new Promise<void>((resolve) => {
    release = resolve;
  });
  const reached = new Promise<void>((resolve) => {
    started = resolve;
  });
  vi.spyOn(docs, 'write').mockImplementation(async (key, value) => {
    if (value.includes('"state":"exited"')) {
      started();
      await blocked;
    }
    await write(key, value);
  });
  let closed = false;
  const closing = f.control
    .handle(f.context, 'terminal.close', { ...params, ...opened })
    .then(() => {
      closed = true;
    });
  await reached;
  try {
    expect(closed).toBe(false);
  } finally {
    release();
    await closing;
  }
});

it.each(['attachment', 'launch'])(
  '启动阶段 %s 失败仍持久化失败实例并可新请求重试',
  async (stage) => {
    const f = await fixture();
    if (stage === 'attachment') {
      vi.spyOn(f.context.processTasks!, 'open').mockRejectedValueOnce(new Error('附件不可用'));
    } else {
      f.launch.mockRejectedValueOnce(new Error('隔离进程意外结束'));
    }
    const params = { workspaceId: 'w', sessionId: 's', requestId: 'bad', columns: 80, rows: 24 };
    const result = (await f.control.handle(f.context, 'terminal.open', params)) as Record<
      string,
      unknown
    >;
    expect(result.state).toBe('failed');
    expect(result.failureReason).toEqual(expect.any(String));
    const restarted = createTerminalControl();
    const stored = (await restarted.handle(f.context, 'terminal.list', {})) as Record<
      string,
      unknown
    >[];
    expect(stored[0]).toMatchObject({ state: 'failed', failureReason: result.failureReason });
    const retry = (await f.control.handle(f.context, 'terminal.open', {
      ...params,
      requestId: 'retry',
    })) as Record<string, unknown>;
    expect(retry.state).toBe('running');
    expect(retry.id).not.toBe(result.id);
    await f.control.handle(f.context, 'terminal.close', { ...params, ...retry });
  },
);

it('运行后隔离进程异常退出持久化 failed，关闭等待该事实', async () => {
  const f = await fixture();
  const params = { workspaceId: 'w', sessionId: 's', requestId: 'r', columns: 80, rows: 24 };
  const opened = (await f.control.handle(f.context, 'terminal.open', params)) as Record<
    string,
    unknown
  >;
  f.finish({ code: null, signal: 'SIGABRT', error: '隔离进程意外结束' });
  const closed = await f.control.handle(f.context, 'terminal.close', { ...params, ...opened });
  expect(closed).toMatchObject({ state: 'failed', failureReason: expect.any(String) });
  const stored = (await createTerminalControl().handle(f.context, 'terminal.list', {})) as Record<
    string,
    unknown
  >[];
  expect(stored).toEqual([]);
  await expect(
    f.control.handle(f.context, 'terminal.read', { ...params, ...opened }),
  ).rejects.toMatchObject({ code: 'PROCESS_CLOSED' });
});

it('显式关闭产生的终止信号记为中断，不显示意外崩溃', async () => {
  const f = await fixture();
  const params = { workspaceId: 'w', sessionId: 's', requestId: 'r', columns: 80, rows: 24 };
  const opened = (await f.control.handle(f.context, 'terminal.open', params)) as Record<
    string,
    unknown
  >;
  const child = await f.launch.mock.results[0]!.value;
  child.stop = async () => f.finish({ code: null, signal: 'SIGKILL' });
  const closed = (await f.control.handle(f.context, 'terminal.close', {
    ...params,
    ...opened,
  })) as Record<string, unknown>;
  expect(closed.state).toBe('interrupted');
  expect(closed.failureReason).toBeUndefined();
});

it.each([
  ['grant-missing-or-revoked', 'authorization'],
  ['PTY_COMPONENT_NOT_EXECUTABLE', 'component-not-executable'],
  ['PTY_COMPONENT_MISSING', 'component-missing'],
  ['PROCESS_CWD_UNAVAILABLE', 'workspace'],
  ['cwd-resolution-failed', 'workspace'],
  ['PROCESS_EXECUTABLE_UNAVAILABLE', 'shell'],
  ['executable-resolution-failed', 'shell'],
  ['SHELL_UNAVAILABLE', 'shell'],
  ['PROCESS_EXITED', 'process'],
])('启动失败 %s 的分类与原因经公开入口持久化', async (code, failureKind) => {
  const f = await fixture();
  f.launch.mockRejectedValueOnce(Object.assign(new Error('不应回显的底层异常'), { code }));
  const params = { workspaceId: 'w', sessionId: 's', requestId: 'r', columns: 80, rows: 24 };
  const opened = (await f.control.handle(f.context, 'terminal.open', params)) as Record<
    string,
    unknown
  >;
  expect(opened).toMatchObject({ state: 'failed', failureKind });
  expect(opened.failureReason).toEqual(expect.any(String));
  const stored = (await createTerminalControl().handle(f.context, 'terminal.list', {})) as Record<
    string,
    unknown
  >[];
  expect(stored[0]).toMatchObject({ failureKind, failureReason: opened.failureReason });
});

it.each([' ', '\t', '\r', '\u0003', '\u001b[A', '粘贴\r第二行'])(
  '原始输入逐字节保留：%j',
  async (text) => {
    const f = await fixture();
    const params = { workspaceId: 'w', sessionId: 's', requestId: 'raw', columns: 80, rows: 24 };
    const opened = (await f.control.handle(f.context, 'terminal.open', params)) as Record<
      string,
      unknown
    >;
    await f.control.handle(f.context, 'terminal.write', { ...params, ...opened, text });
    expect(f.write).toHaveBeenCalledWith(text);
  },
);

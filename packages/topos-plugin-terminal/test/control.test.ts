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
  return { context, write, resize, launch, close, control: createTerminalControl() };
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

import { describe, expect, it, vi } from 'vitest';

import type { DuplexProcess, ProcessExit, ProcessSupervisor } from '@topos/plugin-node-api';

import { createPluginProcessScope } from '@/plugin-process-scope.js';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function childProcess(): DuplexProcess {
  const methods = {
    write: vi.fn(async () => undefined),
    end: vi.fn(),
    stop: vi.fn(async () => undefined),
  };
  return Object.assign(Object.create(methods) as DuplexProcess, {
    exited: new Promise<ProcessExit>(() => undefined),
  });
}

describe('插件进程作用域', () => {
  it('插件与作用域先后停止同一句柄时只调用底层 stop 一次', async () => {
    const child = childProcess();
    const supervisor: ProcessSupervisor = {
      launch: vi.fn(async () => child),
      dispose: vi.fn(async () => undefined),
    };
    const scope = createPluginProcessScope(supervisor);
    const launched = await scope.access.launch({
      command: '/fixture/program',
      args: [],
      cwd: '/fixture-home',
      env: {},
      stdout: () => undefined,
      stderr: () => undefined,
    });

    await expect(launched.write('fixture')).resolves.toBeUndefined();
    expect(() => launched.end()).not.toThrow();
    await launched.stop();
    await scope.close();

    expect(child.stop).toHaveBeenCalledOnce();
  });

  it('关闭与启动交错时回收刚创建的子进程，并拒绝把句柄交回已停用插件', async () => {
    const pending = deferred<DuplexProcess>();
    const supervisor: ProcessSupervisor = {
      launch: vi.fn(() => pending.promise),
      dispose: vi.fn(async () => undefined),
    };
    const scope = createPluginProcessScope(supervisor);
    const launching = scope.access.launch({
      command: '/fixture/program',
      args: [],
      cwd: '/fixture-home',
      env: {},
      stdout: () => undefined,
      stderr: () => undefined,
    });

    const closing = scope.close();
    const child = childProcess();
    pending.resolve(child);

    await expect(launching).rejects.toThrow('插件进程作用域已关闭。');
    await expect(closing).resolves.toBeUndefined();
    expect(child.stop).toHaveBeenCalledOnce();
    expect(supervisor.dispose).not.toHaveBeenCalled();
    await expect(
      scope.access.launch({
        command: '/fixture/another-program',
        args: [],
        cwd: '/fixture-home',
        env: {},
        stdout: () => undefined,
        stderr: () => undefined,
      }),
    ).rejects.toThrow('插件进程作用域已关闭。');
    expect(supervisor.launch).toHaveBeenCalledOnce();
  });
});

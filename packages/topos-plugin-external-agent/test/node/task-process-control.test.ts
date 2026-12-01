import type {
  DuplexProcess,
  PluginProcessRunAttachmentProvider,
  ProcessExit,
} from '@topos/plugin-node-api';
import { describe, expect, it, vi } from 'vitest';

import { createExternalTaskProcessSupervisor } from '@/node/task-process-control.js';

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, reject, resolve };
}

function fixture() {
  const exit = deferred<ProcessExit>();
  const attachmentClose = deferred<void>();
  const child: DuplexProcess = {
    exited: exit.promise,
    write: vi.fn(async () => undefined),
    end: vi.fn(),
    stop: vi.fn(async () => undefined),
  };
  const attachment = {
    processes: {
      workspaceCwd: {} as never,
      launch: vi.fn(async () => child),
    },
    close: vi.fn(() => attachmentClose.promise),
  };
  const runs = {
    open: vi.fn(async () => attachment),
  } as unknown as PluginProcessRunAttachmentProvider;
  const supervisor = createExternalTaskProcessSupervisor({
    runs,
    profiles: async () => [
      { id: 'fixture', name: 'Fixture', provider: 'codex', command: 'codex', enabled: true },
    ],
    environment: {},
  });
  return { attachment, attachmentClose, child, exit, supervisor };
}

describe('外部任务进程的 run attachment 生命周期', () => {
  it('子进程退出后等待 attachment 完整关闭才兑现 exited', async () => {
    const one = fixture();
    const handle = await one.supervisor.launch({
      command: 'codex',
      args: [],
      cwd: '/tmp',
      env: {},
      stdout() {},
      stderr() {},
    });
    const settled = vi.fn();
    void handle.exited.then(settled);

    one.exit.resolve({ code: 0 });
    await vi.waitFor(() => expect(one.attachment.close).toHaveBeenCalledOnce());
    await new Promise<void>((resolve) => {
      setImmediate(resolve);
    });
    expect(settled).not.toHaveBeenCalled();

    one.attachmentClose.resolve();
    await expect(handle.exited).resolves.toEqual({ code: 0 });
    expect(settled).toHaveBeenCalledOnce();
  });

  it('stop 与 dispose 都等待同一份 attachment 关闭', async () => {
    const one = fixture();
    const handle = await one.supervisor.launch({
      command: 'codex',
      args: [],
      cwd: '/tmp',
      env: {},
      stdout() {},
      stderr() {},
    });
    const stopped = vi.fn();
    void handle.stop().then(stopped);
    await Promise.resolve();
    expect(stopped).not.toHaveBeenCalled();

    const disposed = one.supervisor.dispose();
    one.attachmentClose.resolve();
    await disposed;
    expect(stopped).toHaveBeenCalledOnce();
    expect(one.attachment.close).toHaveBeenCalledOnce();
  });

  it('attachment 关闭失败进入 exited 结果，不产生游离 rejection', async () => {
    const one = fixture();
    const handle = await one.supervisor.launch({
      command: 'codex',
      args: [],
      cwd: '/tmp',
      env: {},
      stdout() {},
      stderr() {},
    });

    one.exit.resolve({ code: 0 });
    one.attachmentClose.reject(new Error('CLOSE_FAILED'));

    await expect(handle.exited).rejects.toThrow('CLOSE_FAILED');
    expect(one.attachment.close).toHaveBeenCalledOnce();
    await expect(one.supervisor.dispose()).resolves.toBeUndefined();
  });
  it('启动失败且附件释放也失败时，以 AggregateError 同时保留原始错误与清理错误', async () => {
    const one = fixture();
    const launchError = new Error('LAUNCH_FAILED');
    const cleanupError = new Error('CLOSE_FAILED');
    one.attachment.processes.launch.mockRejectedValueOnce(launchError);
    one.attachmentClose.reject(cleanupError);

    const failure = await one.supervisor
      .launch({ command: 'codex', args: [], cwd: '/tmp', env: {}, stdout() {}, stderr() {} })
      .then(
        () => undefined,
        (error: unknown) => error,
      );

    expect(failure).toBeInstanceOf(AggregateError);
    expect((failure as AggregateError).cause).toBe(launchError);
    expect((failure as AggregateError).errors).toEqual([launchError, cleanupError]);
  });

  it('仅启动失败时原样抛出原始错误', async () => {
    const one = fixture();
    const launchError = new Error('LAUNCH_FAILED');
    one.attachment.processes.launch.mockRejectedValueOnce(launchError);
    one.attachmentClose.resolve();

    await expect(
      one.supervisor.launch({
        command: 'codex',
        args: [],
        cwd: '/tmp',
        env: {},
        stdout() {},
        stderr() {},
      }),
    ).rejects.toBe(launchError);
    expect(one.attachment.close).toHaveBeenCalledOnce();
  });

  it('未取得本机程序授权时给出可恢复的失败原因并保留原始错误', async () => {
    const one = fixture();
    const denial = platformDenial('grant-missing-or-revoked');
    one.attachment.processes.launch.mockRejectedValueOnce(denial);
    one.attachmentClose.resolve();
    const failure = await one.supervisor
      .launch({ command: 'codex', args: [], cwd: '/tmp', env: {}, stdout() {}, stderr() {} })
      .catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).cause).toBe(denial);
    expect(one.attachment.close).toHaveBeenCalledOnce();
  });

  /*
   * 拒绝码不得进入用户可见的那句话（它会写进任务失败与对话正文），但必须沿 `cause` 链保留，
   * 任务执行据此把结构化类别写进任务。
   */
  it.each(['executable-mismatch', 'plugin-inactive', 'grant-missing-or-revoked'])(
    '平台拒绝 %s：可见原因不含内部拒绝码，原始错误留在 cause 上',
    async (code) => {
      const one = fixture();
      const denial = platformDenial(code);
      one.attachment.processes.launch.mockRejectedValueOnce(denial);
      one.attachmentClose.resolve();
      const failure = (await one.supervisor
        .launch({ command: 'codex', args: [], cwd: '/tmp', env: {}, stdout() {}, stderr() {} })
        .catch((error: unknown) => error)) as Error;
      expect(failure.message).not.toContain(code);
      expect(failure.cause).toBe(denial);
    },
  );
});

/** 平台进程能力拒绝启动的真实形态：稳定码挂在 `error.code` 上。 */
function platformDenial(code: string) {
  return Object.assign(new Error(`process capability 拒绝启动：${code}`), { code });
}

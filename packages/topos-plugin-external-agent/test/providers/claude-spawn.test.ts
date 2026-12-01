/**
 * P2-3：SDK 的同步启动钩子经平台进程监督启动本机程序。
 */
import { describe, expect, it, vi } from 'vitest';

import type { DuplexProcess, ProcessExit, ProcessLaunch, ProcessSupervisor } from '@/ports.js';
import { spawnSupervisedClaude } from '@/providers/claude-spawn.js';

function supervisor(fail?: unknown) {
  const launches: ProcessLaunch[] = [];
  const writes: string[] = [];
  const state = { ended: false, stops: 0 };
  let finish!: (exit: ProcessExit) => void;
  const exited = new Promise<ProcessExit>((resolve) => {
    finish = resolve;
  });
  const port: ProcessSupervisor = {
    async launch(options) {
      launches.push(options);
      if (fail !== undefined) {
        throw fail;
      }
      const handle: DuplexProcess = {
        exited,
        async write(data) {
          writes.push(data);
        },
        end() {
          state.ended = true;
        },
        async stop() {
          state.stops += 1;
          finish({ code: null, signal: 'SIGTERM' });
        },
      };
      return handle;
    },
    async dispose() {},
  };
  return { port, launches, writes, state, finish };
}

function spawnOptions(signal = new AbortController().signal) {
  return {
    command: '/bundled/should-not-be-used',
    args: ['--output-format', 'stream-json', '--verbose', '--input-format', 'stream-json'],
    cwd: '/work',
    env: { PATH: '/bin', DROPPED: undefined },
    signal,
  };
}

describe('Claude 启动桥', () => {
  it('只按档案命令名经平台启动；参数原样；写入按序到达；退出转成 exit 事件', async () => {
    const fake = supervisor();
    const child = spawnSupervisedClaude(
      { supervisor: fake.port, command: 'claude', cwd: '/fallback', stderr: () => {} },
      spawnOptions(),
    );
    const exits: unknown[] = [];
    child.on('exit', (code, signal) => exits.push([code, signal]));
    const chunks: string[] = [];
    child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk.toString('utf8')));
    child.stdin.write('a\n');
    child.stdin.write('b\n');
    child.stdin.end();
    await vi.waitFor(() => expect(fake.state.ended).toBe(true));
    fake.launches[0]!.stdout(new TextEncoder().encode('{"x":1}\n'));
    fake.finish({ code: 0 });
    await vi.waitFor(() => expect(exits).toEqual([[0, null]]));
    expect(fake.launches).toHaveLength(1);
    expect(fake.launches[0]).toMatchObject({
      command: 'claude',
      args: spawnOptions().args,
      cwd: '/work',
      env: { PATH: '/bin' },
    });
    expect(fake.writes).toEqual(['a\n', 'b\n']);
    expect(chunks.join('')).toBe('{"x":1}\n');
    expect(child.exitCode).toBe(0);
  });

  it('平台拒绝：原始错误挂在 launchFailure 上并以 error 事件交给 SDK，挂起的写入一并失败', async () => {
    const denial = Object.assign(new Error('denied'), { code: 'grant-missing-or-revoked' });
    const fake = supervisor(denial);
    const child = spawnSupervisedClaude(
      { supervisor: fake.port, command: 'claude', cwd: '/w', stderr: () => {} },
      spawnOptions(),
    );
    const errors: unknown[] = [];
    child.on('error', (error) => errors.push(error));
    const writeErrors: unknown[] = [];
    child.stdin.on('error', (error) => writeErrors.push(error));
    child.stdin.write('a\n');
    await vi.waitFor(() => expect(errors).toEqual([denial]));
    await vi.waitFor(() => expect(writeErrors).toEqual([denial]));
    expect(child.launchFailure).toBe(denial);
    expect(await child.launched).toBeUndefined();
  });

  it('kill 与 SDK 转发的中止都停进程树', async () => {
    const killed = supervisor();
    const one = spawnSupervisedClaude(
      { supervisor: killed.port, command: 'claude', cwd: '/w', stderr: () => {} },
      spawnOptions(),
    );
    expect(one.kill('SIGTERM')).toBe(true);
    expect(one.killed).toBe(true);
    await vi.waitFor(() => expect(killed.state.stops).toBe(1));

    const aborted = supervisor();
    const controller = new AbortController();
    spawnSupervisedClaude(
      { supervisor: aborted.port, command: 'claude', cwd: '/w', stderr: () => {} },
      spawnOptions(controller.signal),
    );
    controller.abort();
    await vi.waitFor(() => expect(aborted.state.stops).toBe(1));
  });
});

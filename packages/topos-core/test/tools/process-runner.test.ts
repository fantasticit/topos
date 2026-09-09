/**
 * `ProcessRunner` 的 Node 实现：真起进程，验证超时与输出上限确实**兜得住**。
 *
 * 这两条只能用真进程测：替身里的「超时」不过是一个自己置上的布尔值，
 * 证明不了一条真的卡住的命令会被收走。
 */
import { describe, expect, it } from 'vitest';

import { createNodeProcessRunner } from '@/node/process-runner';

const SHELL = '/bin/sh';
const runner = createNodeProcessRunner();

const base = { cwd: process.cwd(), env: { PATH: '/usr/bin:/bin' }, timeoutMs: 10_000 };

describe('createNodeProcessRunner', () => {
  it('回传退出码与两路输出', async () => {
    const result = await runner.run({
      ...base,
      argv: [SHELL, '-c', 'printf out; printf err 1>&2; exit 5'],
    });

    expect(result.exitCode).toBe(5);
    expect(result.stdout).toBe('out');
    expect(result.stderr).toBe('err');
    expect(result.timedOut).toBe(false);
  });

  it('超时的进程被收走，并如实标记为超时', async () => {
    const result = await runner.run({
      ...base,
      argv: [SHELL, '-c', 'sleep 30'],
      timeoutMs: 150,
    });

    expect(result.timedOut).toBe(true);
    expect(result.exitCode).toBeNull();
  });

  it('输出超过上限时杀掉进程并标记截断——否则一条 `yes` 就能吃光内存', async () => {
    const result = await runner.run({
      ...base,
      argv: [SHELL, '-c', 'while :; do printf 0123456789; done'],
      maxOutputBytes: 4_096,
      timeoutMs: 10_000,
    });

    expect(result.outputTruncated).toBe(true);
    expect(result.stdout.length).toBeLessThan(64 * 1024);
  });

  it('程序不存在时报告启动失败，而不是伪造一个退出码', async () => {
    const result = await runner.run({
      ...base,
      argv: ['/nonexistent/topos-not-a-program'],
    });

    expect(result.spawnError).toContain('ENOENT');
    expect(result.exitCode).toBeNull();
  });

  it('环境变量表原样下发，不与宿主进程合并', async () => {
    const result = await runner.run({
      ...base,
      argv: [SHELL, '-c', 'printf %s "${TOPOS_ONLY:-unset}|${PATH}"'],
      env: { PATH: '/usr/bin:/bin', TOPOS_ONLY: 'yes' },
    });

    expect(result.stdout).toBe('yes|/usr/bin:/bin');
  });

  it('端口没有 stdin 输入时，子进程从起跑起就收到 EOF', async () => {
    const result = await runner.run({
      ...base,
      argv: [
        process.execPath,
        '-e',
        "process.stdin.once('end',()=>process.stdout.write('eof'));process.stdin.resume()",
      ],
      timeoutMs: 250,
    });

    expect(result.timedOut).toBe(false);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toBe('eof');
  });

  it('空 argv 被拒绝，不去 spawn 一个空程序名', async () => {
    await expect(runner.run({ ...base, argv: [] })).rejects.toThrow(/argv/i);
  });

  it('给了输出回调就边跑边回调，而不是等进程结束再一次性交付', async () => {
    const seen: string[] = [];

    const result = await runner.run({
      ...base,
      argv: [SHELL, '-c', 'printf a; sleep 0.05; printf b'],
      onOutput: (chunk) => seen.push(chunk),
    });

    // 两次而不是一次：一次性交付等于没有进度，长命令照样是一整段静默。
    expect(seen.length).toBeGreaterThan(1);
    expect(seen.join('')).toBe('ab');
    expect(result.stdout).toBe('ab');
  });

  it('标准错误同样进回调——构建工具的进度大多打在这一路', async () => {
    const seen: string[] = [];

    await runner.run({
      ...base,
      argv: [SHELL, '-c', 'printf err 1>&2'],
      onOutput: (chunk) => seen.push(chunk),
    });

    expect(seen.join('')).toBe('err');
  });
});

import { chmod, cp, mkdtemp, readdir, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { launchPty } from '@/node/pty-supervisor.js';
import { PTY_BOOTSTRAP } from '@/node/pty-bootstrap.js';
import { createNodeProcessSupervisor } from '@/node/supervisor.js';

let directory: string;
let bootstrap: string;
const cleanups: (() => Promise<void>)[] = [];
beforeEach(async () => {
  directory = await mkdtemp(path.join(tmpdir(), 'topos-pty-isolation-'));
  const require = createRequire(import.meta.url);
  const root = path.dirname(require.resolve('node-pty/package.json'));
  const copy = path.join(directory, 'node-pty');
  await cp(root, copy, { recursive: true });
  for (const folder of ['build/Release', `prebuilds/${process.platform}-${process.arch}`]) {
    const entries: string[] = await readdir(path.join(copy, folder)).catch(() => []);
    if (entries.includes('spawn-helper')) {
      await chmod(path.join(copy, folder, 'spawn-helper'), 0o755);
    }
  }
  bootstrap = PTY_BOOTSTRAP.replace('require(message.module)', `require(${JSON.stringify(copy)})`);
});
afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((close) => close()));
  await rm(directory, { recursive: true, force: true });
});
const options = () => ({
  command: '/bin/sh',
  args: ['-f'],
  cwd: directory,
  env: { PATH: '/usr/bin:/bin' },
  stdout: () => undefined,
  stderr: () => undefined,
  pty: { columns: 80, rows: 24 },
});

it.skipIf(process.platform === 'win32')('真实 PTY 回显退出；父进程从未加载 pty.node', async () => {
  const pid = process.pid;
  let output = '';
  const handle = await launchPty(
    { ...options(), stdout: (bytes) => (output += Buffer.from(bytes).toString()) },
    bootstrap,
  );
  cleanups.push(() => handle.stop());
  await handle.write("printf '\\n%s\\n' R26K_OK; exit 0\r");
  expect(await handle.exited).toEqual({ code: 0 });
  expect(output.split(/\r?\n/)).toContain('R26K_OK');
  expect(process.pid).toBe(pid);
  const loaded = process.report.getReport() as unknown as { sharedObjects: string[] };
  expect(loaded.sharedObjects.filter((file) => file.endsWith('/pty.node'))).toEqual([]);
});

it.skipIf(process.platform === 'win32')(
  '真实隔离进程在 ready 前 abort：拒绝启动且其他执行仍可用',
  async () => {
    const supervisor = createNodeProcessSupervisor({ resolveProgram: async (command) => command });
    cleanups.push(() => supervisor.dispose());
    const pid = process.pid;
    const crashing = bootstrap.replace('const pty =', 'process.abort(); const pty =');
    await expect(launchPty(options(), crashing)).rejects.toThrow();
    const other = await supervisor.launch({ ...options(), pty: undefined, args: ['-c', 'exit 0'] });
    expect(await other.exited).toEqual({ code: 0 });
    expect(process.pid).toBe(pid);
  },
);

it.skipIf(process.platform === 'win32')(
  'ready 后真实 abort：输入与尺寸等待收敛、PTY 组被收回、可重试',
  async () => {
    const crashing = bootstrap.replace(
      "if (message.type === 'write') child.write(message.text);",
      "if (message.type === 'write') { process.abort(); }",
    );
    const handle = await launchPty(options(), crashing);
    cleanups.push(() => handle.stop());
    const writing = handle.write('input');
    handle.resize!(100, 30);
    await expect(writing).rejects.toThrow();
    expect(await handle.exited).toMatchObject({
      signal: 'SIGABRT',
      code: null,
      error: expect.any(String),
    });
    await handle.stop();
    await expect(handle.write('late')).rejects.toThrow();
    await expect
      .poll(() => {
        try {
          process.kill(handle.pid!, 0);
          return true;
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === 'ESRCH') {
            return false;
          }
          throw error;
        }
      })
      .toBe(false);
    const retry = await launchPty(options(), bootstrap);
    cleanups.push(() => retry.stop());
    await retry.write('exit 0\r');
    expect(await retry.exited).toEqual({ code: 0 });
  },
);

it('非法尺寸在启动前拒绝', async () => {
  await expect(launchPty({ ...options(), pty: { columns: 0, rows: 24 } })).rejects.toThrow();
});

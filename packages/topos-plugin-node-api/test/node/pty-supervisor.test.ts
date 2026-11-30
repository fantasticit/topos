import { chmod, cp, mkdtemp, readdir, rm, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createProcessContext } from '@topos/core';
import type { ToposPluginManifest } from '@topos/plugin-contract';
import { createNodeProcessPlatform } from '@/node/process-platform.js';
import { createProcessGrantLedger } from '@/node/process-grant-ledger.js';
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
  for (const folder of [
    'build/Release',
    'build/Debug',
    `prebuilds/${process.platform}-${process.arch}`,
  ]) {
    const entries: string[] = await readdir(path.join(copy, folder)).catch(() => []);
    if (entries.includes('spawn-helper')) {
      await chmod(path.join(copy, folder, 'spawn-helper'), 0o755);
    }
  }
  bootstrap = PTY_BOOTSTRAP.replaceAll(
    'message.module',
    JSON.stringify(path.join(copy, 'lib/index.js')),
  );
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

it.skipIf(process.platform === 'win32')(
  '真实 helper 0644 被识别为组件不可执行且权限未被运行期修改',
  async () => {
    for (const folder of [
      'build/Release',
      'build/Debug',
      `prebuilds/${process.platform}-${process.arch}`,
    ]) {
      const helper = path.join(directory, 'node-pty', folder, 'spawn-helper');
      const entries: string[] = await readdir(path.dirname(helper)).catch(() => []);
      if (entries.includes('spawn-helper')) {
        await chmod(helper, 0o644);
      }
    }
    await expect(launchPty(options(), bootstrap)).rejects.toMatchObject({
      code: 'PTY_COMPONENT_NOT_EXECUTABLE',
    });
    const plugin = { id: 'fixture.process', version: '1.0.0', generation: 1 };
    const digest = `sha256:${'a'.repeat(64)}` as const;
    const permissions = {
      pty: true,
      args: { fixedPrefixes: [[]], allowTrailing: true, maxCount: 10, maxBytes: 1024 },
      env: { inheritKeys: [], literalKeys: [], secretSlots: [] },
      cwd: { kinds: ['user-home'] as const },
      network: false,
      gui: false,
      signals: ['terminate'] as const,
      readyDeadlineMs: 5000,
      health: 'process' as const,
      restart: { maxAttempts: 0, windowMs: 60000 },
    };
    const executable = {
      id: 'program',
      source: 'system' as const,
      commandNames: ['sh'],
      userSelected: true,
      permissions,
    };
    const manifest = {
      id: plugin.id,
      version: plugin.version,
      runtime: {
        nativeCapabilities: [
          { id: 'process', version: 1, requestId: 'interactive', executables: [executable] },
        ],
      },
    } as unknown as ToposPluginManifest;
    const context = createProcessContext({ home: directory });
    const platform = createNodeProcessPlatform({
      docs: context.docs,
      home: directory,
      environment: {},
      catalogOf: () => ({
        manifest,
        source: 'bundled',
        state: 'active',
        packageRoot: directory,
        digest,
        nativeCapabilities: ['process'],
      }),
      deployment: {
        version: 1,
        executables: [
          {
            plugin: { id: plugin.id, packageDigest: digest },
            requestId: 'interactive',
            executableId: 'program',
            source: 'system',
            permissions,
          },
        ],
      },
      resolver: { resolve: async () => ({ source: 'system', path: '/bin/sh', sha256: digest }) },
      backend: { launch: (_authorized, request) => launchPty(request, bootstrap) },
    });
    cleanups.push(() => platform.close());
    await createProcessGrantLedger(context.docs).issue(
      {
        version: 1,
        plugin: { id: plugin.id, packageDigest: digest },
        capability: 'process',
        requestId: 'interactive',
        executableId: 'program',
        executable: { source: 'system', path: '/bin/sh', sha256: digest },
        permissions,
      },
      0,
    );
    const access = platform.provider.access(plugin, {
      assertActive: () => ({ plugin, kind: 'user', id: 'local', epoch: 1 }),
      onInvalidate: () => () => undefined,
    });
    await expect(
      access.launch({
        requestId: 'interactive',
        executableId: 'program',
        args: ['-f'],
        inheritEnvKeys: [],
        cwdKind: 'user-home',
        network: false,
        gui: false,
        signals: ['terminate'],
        readyDeadlineMs: 5000,
        health: 'process',
        restart: { maxAttempts: 0, windowMs: 60000 },
        pty: { columns: 80, rows: 24 },
        stdout: () => undefined,
        stderr: () => undefined,
      }),
    ).rejects.toMatchObject({ code: 'PTY_COMPONENT_NOT_EXECUTABLE' });
    for (const folder of [
      'build/Release',
      'build/Debug',
      `prebuilds/${process.platform}-${process.arch}`,
    ]) {
      const helper = path.join(directory, 'node-pty', folder, 'spawn-helper');
      const metadata = await stat(helper).catch(() => undefined);
      if (metadata) {
        expect(metadata.mode & 0o777).toBe(0o644);
      }
    }
  },
);

it.skipIf(process.platform === 'win32')('helper 缺失与没有执行权限分别诊断', async () => {
  for (const folder of [
    'build/Release',
    'build/Debug',
    `prebuilds/${process.platform}-${process.arch}`,
  ]) {
    await rm(path.join(directory, 'node-pty', folder, 'spawn-helper'), { force: true });
  }
  await expect(launchPty(options(), bootstrap)).rejects.toMatchObject({
    code: 'PTY_COMPONENT_MISSING',
  });
});

it('真实工作目录不可用时不误报组件故障', async () => {
  await expect(
    launchPty({ ...options(), cwd: path.join(directory, 'missing') }, bootstrap),
  ).rejects.toMatchObject({ code: 'PROCESS_CWD_UNAVAILABLE' });
});

it.skipIf(process.platform === 'win32')('命令解释器不存在时单独诊断', async () => {
  await expect(
    launchPty({ ...options(), command: path.join(directory, 'missing-shell') }, bootstrap),
  ).rejects.toMatchObject({ code: 'PROCESS_EXECUTABLE_UNAVAILABLE' });
});

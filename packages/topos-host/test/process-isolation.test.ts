import { chmod, cp, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, it, vi } from 'vitest';
import type { ProcessPermissionsV1, ToposPluginManifest } from '@topos/plugin-contract';
import { backgroundServiceContribution } from '@topos/plugin-node-api';
import { createNodeProcessSupervisor } from '@topos/plugin-node-api/node';
import {
  createPluginContributionRegistry,
  type PluginRuntimeCatalogEntry,
} from '@topos/plugin-runtime';
import { createDesktopHost } from '@/main.js';
import { dispatchControl } from '@/control.js';
import { previewProcessGrants, confirmProcessGrants } from '@/process-grant-rpc.js';
import { revokeHostProcessGrant } from '@/host-process-policy-wire.js';
import { createPluginProcessTasks } from '@/plugin-process-tasks.js';

// 仅替换模块解析位置；启动、原生模块、abort 与回收均使用真实进程。
const fixture = vi.hoisted(() => ({ module: '' }));
vi.mock('node:module', async (original) => {
  const module = await original<typeof import('node:module')>();
  return {
    ...module,
    createRequire: (...args: Parameters<typeof createRequire>) => {
      const require = module.createRequire(...args);
      const resolve = require.resolve.bind(require);
      require.resolve = Object.assign(
        (id: string) => (id === 'node-pty' && fixture.module ? fixture.module : resolve(id)),
        require.resolve,
      );
      return Object.assign(
        ((id: string) =>
          require(id === 'node-pty' && fixture.module ? fixture.module : id)) as NodeJS.Require,
        require,
      );
    },
  };
});

const plugin = { id: 'fixture.process', version: '1.0.0', generation: 1 } as const;
const digest = `sha256:${'a'.repeat(64)}` as const;
const permissions: ProcessPermissionsV1 = {
  pty: true,
  args: { fixedPrefixes: [['-f']], allowTrailing: true, maxCount: 5, maxBytes: 1024 },
  env: { inheritKeys: [], literalKeys: [], secretSlots: [] },
  cwd: { kinds: ['workspace'] },
  network: false,
  gui: false,
  signals: ['terminate', 'interrupt'],
  readyDeadlineMs: 5000,
  health: 'process',
  restart: { maxAttempts: 0, windowMs: 60000 },
};

async function prepareNative(root: string, mode: 'before' | 'after' | 'normal') {
  const require = createRequire(path.resolve('../topos-plugin-node-api/package.json'));
  const source = path.dirname(require.resolve('node-pty/package.json'));
  const copied = path.join(root, `native-${mode}`);
  await cp(source, copied, { recursive: true });
  for (const folder of ['build/Release', `prebuilds/${process.platform}-${process.arch}`]) {
    const entries: string[] = await readdir(path.join(copied, folder)).catch(() => []);
    if (entries.includes('spawn-helper')) {
      await chmod(path.join(copied, folder, 'spawn-helper'), 0o755);
    }
  }
  const shim = path.join(copied, 'lib', `entry-${mode}.cjs`);
  await writeFile(
    shim,
    `
    const pty = require(${JSON.stringify(copied)});
    const spawn = pty.spawn;
    exports.spawn = (...args) => {
      ${mode === 'before' ? 'process.abort();' : ''}
      const child = spawn(...args);
      ${mode === 'after' ? 'child.write = () => process.abort();' : ''}
      return child;
    };
  `,
  );
  fixture.module = shim;
}

function catalog(): PluginRuntimeCatalogEntry {
  return {
    manifest: {
      id: plugin.id,
      version: plugin.version,
      protocol: { major: 1, minor: 0 },
      runtime: {
        entry: './dist/plugin.js',
        nativeCapabilities: [
          {
            id: 'process',
            version: 1,
            requestId: 'interactive',
            executables: [
              {
                id: 'shell',
                source: 'system',
                commandNames: ['sh'],
                userSelected: true,
                permissions,
              },
            ],
          },
        ],
      },
    } as unknown as ToposPluginManifest,
    source: 'bundled',
    state: 'active',
    packageRoot: '/fixture',
    digest,
    nativeCapabilities: ['process'],
  } as PluginRuntimeCatalogEntry;
}

it.skipIf(process.platform === 'win32')(
  '真实 abort 不改变宿主 pid：RPC、其他会话、撤权及工作区关闭持续成立',
  async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'topos-host-isolation-'));
    const supervisor = createNodeProcessSupervisor({ resolveProgram: async (command) => command });
    const launchedPids: number[] = [];
    const contributions = createPluginContributionRegistry();
    contributions.register(
      plugin,
      'background-service',
      'fixture',
      backgroundServiceContribution(() => ({ close: async () => undefined })),
    );
    const host = createDesktopHost(
      { home: path.join(root, 'home'), userId: 'local' },
      {
        pluginCatalog: [catalog()],
        pluginContributions: contributions,
        processPolicy: {
          deployment: {
            version: 1,
            executables: [
              {
                plugin: { id: plugin.id, packageDigest: digest },
                requestId: 'interactive',
                executableId: 'shell',
                source: 'system',
                permissions,
              },
            ],
          },
          backend: {
            launch: async (_authorized, launch) => {
              const handle = await supervisor.launch(launch);
              if (handle.pid !== undefined) {
                launchedPids.push(handle.pid);
              }
              return handle;
            },
            dispose: () => supervisor.dispose(),
          },
        },
      },
    );
    const pid = process.pid;
    const attachments: { close(): Promise<void> }[] = [];
    const tasks = createPluginProcessTasks(host, plugin);
    const launch = async (stdout: (bytes: Uint8Array) => void = () => undefined) => {
      const task = await tasks.open({ workspaceId: 'w', operationId: crypto.randomUUID() });
      attachments.push(task);
      return task.processes.launch({
        requestId: 'interactive',
        executableId: 'shell',
        args: ['-f'],
        inheritEnvKeys: [],
        cwdKind: 'workspace',
        cwdReference: task.processes.workspaceCwd,
        network: false,
        gui: false,
        signals: ['terminate', 'interrupt'],
        readyDeadlineMs: 5000,
        health: 'process',
        restart: { maxAttempts: 0, windowMs: 60000 },
        stdout,
        stderr: () => undefined,
        pty: { columns: 80, rows: 24 },
      });
    };
    const grant = async () => {
      const offer = await previewProcessGrants(host, plugin.id, [
        { requestId: 'interactive', executableId: 'shell', command: '/bin/sh' },
      ]);
      if (offer.token) {
        await confirmProcessGrants(host, offer.token);
      }
    };
    try {
      await host.createWorkspace('w', '隔离验证', path.join(root, 'workspace'));
      await host.createSession('other', 'w');
      await grant();
      await prepareNative(root, 'normal');
      let survivorOutput = '';
      const survivor = await launch((bytes) => {
        survivorOutput += Buffer.from(bytes).toString();
      });
      await prepareNative(root, 'before');
      await expect(launch()).rejects.toThrow();
      await prepareNative(root, 'after');
      const crashed = await launch();
      await expect(crashed.write('input')).rejects.toThrow();
      expect(await crashed.exited).toMatchObject({ signal: 'SIGABRT' });
      expect(process.pid).toBe(pid);
      expect(
        await dispatchControl(host, {
          jsonrpc: '2.0',
          id: 1,
          method: 'session.list',
          params: { workspaceId: 'w' },
        }),
      ).toHaveProperty('result');
      await prepareNative(root, 'normal');
      await survivor.write("printf '\\n%s\\n' R26K_OTHER; exit 0\r");
      expect(await survivor.exited).toMatchObject({ code: 0 });
      expect(survivorOutput.split(/\r?\n/)).toContain('R26K_OTHER');
      const revoked = await launch();
      await revokeHostProcessGrant(host, {
        plugin: { id: plugin.id, packageDigest: digest },
        requestId: 'interactive',
        executableId: 'shell',
      });
      await revoked.exited;
      await expect(revoked.write('late')).rejects.toThrow();
      await grant();
      const closed = await launch();
      let resume!: () => void;
      let entered!: () => void;
      const gate = new Promise<void>((resolve) => {
        resume = resolve;
      });
      const reached = new Promise<void>((resolve) => {
        entered = resolve;
      });
      const workspaceOf = host.workspaceOf.bind(host);
      vi.spyOn(host, 'workspaceOf').mockImplementationOnce(async (id) => {
        entered();
        await gate;
        return workspaceOf(id);
      });
      const opening = tasks.open({ workspaceId: 'w', operationId: 'pending-close' });
      void opening.catch(() => undefined);
      await reached;
      const closing = host.removeWorkspace('w');
      // 用已有进程的退出事实确认关闭已开始，再恢复待打开附件。
      await closed.exited;
      await expect(tasks.open({ workspaceId: 'w', operationId: 'during-close' })).rejects.toThrow();
      resume();
      await closing;
      await expect(opening).rejects.toThrow();
      await closed.exited;
      await expect(closed.write('late')).rejects.toThrow();
      await expect
        .poll(() =>
          launchedPids.filter((pid) => {
            try {
              process.kill(pid, 0);
              return true;
            } catch (error) {
              if ((error as NodeJS.ErrnoException).code === 'ESRCH') {
                return false;
              }
              throw error;
            }
          }),
        )
        .toEqual([]);
      await expect(tasks.open({ workspaceId: 'w', operationId: 'after-close' })).rejects.toThrow();
      await host.createWorkspace('w', '重新打开', path.join(root, 'workspace'));
      const reopened = await launch();
      await reopened.write('exit 0\r');
      expect(await reopened.exited).toMatchObject({ code: 0 });
      const report = process.report.getReport() as unknown as { sharedObjects: string[] };
      expect(report.sharedObjects.filter((file) => file.endsWith('/pty.node'))).toEqual([]);
    } finally {
      fixture.module = '';
      await Promise.all(attachments.map((one) => one.close()));
      await host.dispose();
      await rm(root, { recursive: true, force: true });
    }
  },
  30000,
);

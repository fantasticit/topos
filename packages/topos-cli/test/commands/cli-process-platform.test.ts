import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { createProcessContext } from '@topos/core';
import type { ToposPluginManifest } from '@topos/plugin-contract';
import type { PluginProcessLaunch } from '@topos/plugin-node-api';
import { createProcessGrantLedger } from '@topos/plugin-node-api/node';
import {
  createPluginContributionRegistry,
  type PluginRuntimeCatalogEntry,
} from '@topos/plugin-runtime';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createCliProcessPlatform } from '@/commands/cli-process-platform.js';
import { openCliPluginProcessInvocation } from '@/commands/plugin-process-access.js';

const roots: string[] = [];
const plugin = { id: '@fixture/process', version: '1.0.0', generation: 2 } as const;
const permissions = {
  args: { fixedPrefixes: [['--version']], allowTrailing: false, maxCount: 1, maxBytes: 16 },
  env: { inheritKeys: [], literalKeys: [], secretSlots: [] },
  cwd: { kinds: ['user-home'] },
  network: false,
  gui: false,
  signals: ['terminate'],
  readyDeadlineMs: 1_000,
  health: 'process',
  restart: { maxAttempts: 0, windowMs: 60_000 },
} as const;
const catalog: PluginRuntimeCatalogEntry = {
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
          requestId: 'probe',
          executables: [
            {
              id: 'tool',
              source: 'system',
              commandNames: ['tool'],
              userSelected: true,
              permissions,
            },
          ],
        },
      ],
    },
    capability: {
      key: 'fixture',
      title: 'Fixture',
      description: 'Fixture',
      defaultEnabled: true,
      dependencies: [],
      requires: [],
      modelSlots: [],
    },
    declares: {
      tools: [],
      promptSections: [],
      interceptors: [],
      executors: [],
      backgroundServices: [],
      settingsNamespaces: [],
      controls: [],
      surfaces: [],
    },
  } as unknown as ToposPluginManifest,
  source: 'bundled',
  packageRoot: '/fixture',
  digest: `sha256:${'a'.repeat(64)}`,
  nativeCapabilities: ['process'],
  state: 'active',
};
const launch: PluginProcessLaunch = {
  requestId: 'probe',
  executableId: 'tool',
  args: ['--version'],
  inheritEnvKeys: [],
  cwdKind: 'user-home',
  network: false,
  gui: false,
  signals: ['terminate'],
  readyDeadlineMs: 500,
  health: 'process',
  restart: { maxAttempts: 0, windowMs: 60_000 },
  stdout: () => undefined,
  stderr: () => undefined,
};

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe('CLI process capability 组合根', () => {
  it('默认零 grant 在 resolver/backend 前拒绝真实插件命令 invocation', async () => {
    const home = await mkdtemp(path.join(os.tmpdir(), 'topos-cli-process-'));
    roots.push(home);
    const runtime = createProcessContext({ home, homedir: home });
    const resolve = vi.fn();
    const backend = { launch: vi.fn(), dispose: vi.fn(async () => undefined) };
    const platform = createCliProcessPlatform({
      runtime,
      catalog: [catalog],
      environment: {},
      deployment: { version: 1, executables: [] },
      resolver: { resolve },
      backend,
    });
    const invocation = openCliPluginProcessInvocation(plugin, 'fixture', platform.provider);
    try {
      await expect(invocation.access.launch(launch)).rejects.toThrow('grant-missing');
      expect(resolve).not.toHaveBeenCalled();
      expect(backend.launch).not.toHaveBeenCalled();
    } finally {
      invocation.close();
      await platform.close();
      runtime.dispose();
    }
    expect(backend.dispose).toHaveBeenCalledOnce();
  });

  it('exact owner generation 排空时先回收 run scope 进程，再拒绝后续启动', async () => {
    const home = await mkdtemp(path.join(os.tmpdir(), 'topos-cli-process-drain-'));
    roots.push(home);
    const runtime = createProcessContext({ home, homedir: home });
    const executable = {
      source: 'system' as const,
      path: '/usr/bin/tool',
      sha256: `sha256:${'b'.repeat(64)}` as const,
    };
    await createProcessGrantLedger(runtime.docs).issue(
      {
        version: 1,
        plugin: {
          id: plugin.id,
          packageDigest: catalog.digest as `sha256:${string}`,
        },
        capability: 'process',
        requestId: 'probe',
        executableId: 'tool',
        executable,
        permissions,
      },
      0,
    );
    const stop = vi.fn(async () => undefined);
    const backend = {
      launch: vi.fn(async () => ({
        exited: new Promise<never>(() => undefined),
        write: vi.fn(async () => undefined),
        end: vi.fn(),
        stop,
      })),
      dispose: vi.fn(async () => undefined),
    };
    const platform = createCliProcessPlatform({
      runtime,
      catalog: [catalog],
      environment: {},
      deployment: {
        version: 1,
        executables: [
          {
            plugin: {
              id: plugin.id,
              packageDigest: catalog.digest as `sha256:${string}`,
            },
            requestId: 'probe',
            executableId: 'tool',
            source: 'system',
            permissions,
          },
        ],
      },
      resolver: { resolve: vi.fn(async () => executable) },
      backend,
    });
    const registry = createPluginContributionRegistry();
    registry.beginActivation(plugin, catalog.manifest);
    await registry.completeActivation(plugin);
    const attachment = await platform
      .runs(plugin, registry)
      .open({ runId: 'fixture', workspaceRoot: home });
    await attachment.processes.launch(launch);

    await expect(registry.drain(plugin)).resolves.toMatchObject({ state: 'disabled' });
    expect(stop).toHaveBeenCalledOnce();
    await expect(attachment.processes.launch(launch)).rejects.toThrow(/失效|过期/u);
    await expect(
      platform.runs(plugin, registry).open({ runId: 'late', workspaceRoot: home }),
    ).rejects.toThrow(/更新|运行状态/u);

    await attachment.close();
    await platform.close();
    runtime.dispose();
  });
});

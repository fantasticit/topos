import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { createProcessContext } from '@topos/core';
import type { ToposPluginManifest } from '@topos/plugin-contract';
import type { PluginProcessLaunch } from '@topos/plugin-node-api';
import type { PluginRuntimeCatalogEntry } from '@topos/plugin-runtime';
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
});

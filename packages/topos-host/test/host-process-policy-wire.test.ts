import { describe, expect, it, vi } from 'vitest';

import type { ProcessPermissionsV1, ToposPluginManifest } from '@topos/plugin-contract';
import {
  backgroundServiceContribution,
  type PluginDataScopeHandle,
  type PluginDataScopeIdentity,
  type PluginProcessLaunch,
} from '@topos/plugin-node-api';
import {
  createPluginContributionRegistry,
  type PluginRuntimeCatalogEntry,
} from '@topos/plugin-runtime';
import { createProcessGrantLedger } from '@topos/plugin-node-api/node';

import {
  hostPluginProcessAccessProvider,
  launchHostPluginProcess,
  revokeHostProcessGrant,
} from '@/host-process-policy-wire.js';
import { processDeploymentCeilingOf } from '@/local-process-deployment.js';
import { createDesktopHost } from '@/main.js';

import { tempHome } from './support.js';

const PACKAGE_DIGEST = `sha256:${'a'.repeat(64)}` as const;
const BINARY_DIGEST = `sha256:${'b'.repeat(64)}` as const;
const plugin = { id: 'fixture.process', version: '1.0.0', generation: 7 } as const;
const scopeIdentity = { plugin, kind: 'user', id: 'local', epoch: 3 } as const;
function controlledScope(identity: PluginDataScopeIdentity = scopeIdentity) {
  let active = true;
  const listeners = new Set<() => void>();
  const scope: PluginDataScopeHandle = {
    assertActive() {
      if (!active) {
        throw new Error('scope expired');
      }
      return identity;
    },
    onInvalidate(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return {
    scope,
    listenerCount: () => listeners.size,
    invalidate() {
      active = false;
      for (const listener of [...listeners]) {
        listener();
      }
      listeners.clear();
    },
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
const permissions: ProcessPermissionsV1 = {
  args: { fixedPrefixes: [['serve']], allowTrailing: true, maxCount: 2, maxBytes: 16 },
  env: { inheritKeys: [], literalKeys: [], secretSlots: [] },
  cwd: { kinds: ['user-home'] },
  network: false,
  gui: false,
  signals: ['terminate'],
  readyDeadlineMs: 1_000,
  health: 'process',
  restart: { maxAttempts: 0, windowMs: 60_000 },
};
const launch: PluginProcessLaunch = {
  requestId: 'worker',
  executableId: 'server',
  args: ['serve'],
  inheritEnvKeys: [],
  cwdKind: 'user-home' as const,
  network: false,
  gui: false,
  signals: ['terminate'],
  readyDeadlineMs: 500,
  health: 'process',
  restart: { maxAttempts: 0, windowMs: 60_000 },
  stdout: () => undefined,
  stderr: () => undefined,
};
const stoppedProcess = (stop: () => Promise<void>) => ({
  exited: Promise.resolve({ code: 0 }),
  write: async () => undefined,
  end: () => undefined,
  stop,
});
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
          requestId: 'worker',
          executables: [
            {
              id: 'server',
              source: 'packaged',
              path: 'bin/server',
              sha256: BINARY_DIGEST,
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
  packageRoot: '/catalog/fixture.process',
  digest: PACKAGE_DIGEST,
  nativeCapabilities: ['process'],
  state: 'active',
};
const deployment = {
  version: 1 as const,
  executables: [
    {
      plugin: { id: plugin.id, packageDigest: PACKAGE_DIGEST },
      requestId: 'worker',
      executableId: 'server',
      source: 'packaged' as const,
      permissions,
    },
  ],
};
const draft = {
  version: 1 as const,
  plugin: { id: plugin.id, packageDigest: PACKAGE_DIGEST },
  capability: 'process' as const,
  requestId: 'worker',
  executableId: 'server',
  executable: { source: 'packaged' as const, path: 'bin/server', sha256: BINARY_DIGEST },
  permissions,
};

describe('Host process policy 生产 Wire', () => {
  it('默认空 ceiling 在 resolver/backend 前 fail-closed', async () => {
    let resolves = 0;
    let launches = 0;
    const currentScope = controlledScope();
    const host = createDesktopHost(
      { home: await tempHome(), userId: 'local' },
      {
        pluginCatalog: [catalog],
        processPolicy: {
          deployment: processDeploymentCeilingOf([catalog]),
          resolver: {
            resolve: async () => {
              resolves += 1;
              return draft.executable;
            },
          },
          backend: {
            launch: async () => {
              launches += 1;
              return stoppedProcess(async () => undefined);
            },
          },
        },
      },
    );
    await createProcessGrantLedger(host.process.docs).issue(draft, 0);

    await expect(
      launchHostPluginProcess(host, { plugin, scope: currentScope.scope, launch }),
    ).resolves.toEqual({ ok: false, code: 'deployment-denied' });
    expect({ resolves, launches }).toEqual({ resolves: 0, launches: 0 });
    await host.dispose();
  });

  it('workspace cwd 只从当前 run scope 的受约束引用进入 backend', async () => {
    const workspacePermissions = { ...permissions, cwd: { kinds: ['workspace'] as const } };
    const workspaceCatalog = {
      ...catalog,
      manifest: {
        ...catalog.manifest,
        runtime: {
          ...catalog.manifest.runtime,
          nativeCapabilities: catalog.manifest.runtime.nativeCapabilities?.map((capability) => ({
            ...capability,
            executables: capability.executables.map((executable) => ({
              ...executable,
              permissions: workspacePermissions,
            })),
          })),
        },
      },
    } as PluginRuntimeCatalogEntry;
    const workspaceDeployment = {
      ...deployment,
      executables: deployment.executables.map((executable) => ({
        ...executable,
        permissions: workspacePermissions,
      })),
    };
    const workspaceDraft = { ...draft, permissions: workspacePermissions };
    const runScope = controlledScope({ ...scopeIdentity, kind: 'run' as const, id: 'run-1' });
    let backendCwd: string | undefined;
    const host = createDesktopHost(
      { home: await tempHome(), userId: 'local' },
      {
        pluginCatalog: [workspaceCatalog],
        processPolicy: {
          deployment: workspaceDeployment,
          workspaceRootOf: async (identity) => `/trusted/${identity.id}`,
          resolver: { resolve: async () => workspaceDraft.executable },
          backend: {
            launch: async (_authorized, request) => {
              backendCwd = request.cwd;
              return stoppedProcess(async () => undefined);
            },
          },
        },
      },
    );
    await createProcessGrantLedger(host.process.docs).issue(workspaceDraft, 0);
    const access = hostPluginProcessAccessProvider(host)?.access(plugin, runScope.scope);
    if (access === undefined) {
      throw new Error('Host process provider 未安装。');
    }

    await expect(
      access.launch({
        ...launch,
        cwdKind: 'workspace',
        cwdReference: access.workspaceCwd,
      }),
    ).resolves.toBeDefined();
    expect(backendCwd).toBe('/trusted/run-1');
    await host.dispose();
  });

  it('解析可执行文件时读的是此刻的 PATH：就绪后回填的那份不能因装配时取值而失效', async () => {
    const runScope = controlledScope({ ...scopeIdentity, kind: 'run' as const, id: 'run-1' });
    vi.stubEnv('PATH', '/usr/bin');
    const seen: (string | undefined)[] = [];
    const host = createDesktopHost(
      { home: await tempHome(), userId: 'local' },
      {
        pluginCatalog: [catalog],
        processPolicy: {
          deployment,
          resolver: {
            resolve: async ({ pathValue }) => {
              seen.push(pathValue);
              return draft.executable;
            },
          },
          backend: { launch: async () => stoppedProcess(async () => undefined) },
        },
      },
    );
    await createProcessGrantLedger(host.process.docs).issue(draft, 0);
    vi.stubEnv('PATH', '/from/user/shell:/usr/bin');
    const access = hostPluginProcessAccessProvider(host)?.access(plugin, runScope.scope);
    await access?.launch(launch);
    vi.unstubAllEnvs();
    expect(seen).toEqual(['/from/user/shell:/usr/bin']);
    await host.dispose();
  });

  it('Host 关闭时先排空后台 owner，再 dispose process backend', async () => {
    const events: string[] = [];
    const contributions = createPluginContributionRegistry();
    contributions.register(
      plugin,
      'background-service',
      'fixture',
      backgroundServiceContribution(() => ({
        close: async () => {
          events.push('background-close');
        },
      })),
    );
    const host = createDesktopHost(
      { home: await tempHome(), userId: 'local' },
      {
        pluginContributions: contributions,
        pluginCatalog: [catalog],
        processPolicy: {
          deployment,
          resolver: { resolve: async () => draft.executable },
          backend: {
            launch: async () => stoppedProcess(async () => undefined),
            dispose: async () => {
              events.push('backend-dispose');
            },
          },
        },
      },
    );

    await host.dispose();

    expect(events).toEqual(['background-close', 'backend-dispose']);
  });

  it('catalog 可达；缺 grant/撤权/部署拒绝均在 resolver/backend 前 fail-closed', async () => {
    let resolves = 0;
    let launches = 0;
    const currentScope = controlledScope();
    const host = createDesktopHost(
      { home: await tempHome(), userId: 'local' },
      {
        pluginCatalog: [catalog],
        processPolicy: {
          deployment,
          resolver: {
            resolve: async () => {
              resolves += 1;
              return draft.executable;
            },
          },
          backend: {
            launch: async () => {
              launches += 1;
              return stoppedProcess(async () => undefined);
            },
          },
        },
      },
    );
    const request = { plugin, scope: currentScope.scope, launch };
    expect(await launchHostPluginProcess(host, request)).toMatchObject({ ok: false });
    expect({ resolves, launches }).toEqual({ resolves: 0, launches: 0 });

    const ledger = createProcessGrantLedger(host.process.docs);
    await ledger.issue(draft, 0);
    expect(await launchHostPluginProcess(host, request)).toMatchObject({ ok: true });
    expect({ resolves, launches }).toEqual({ resolves: 1, launches: 1 });

    await ledger.revoke(draft);
    expect(await launchHostPluginProcess(host, request)).toMatchObject({ ok: false });
    expect({ resolves, launches }).toEqual({ resolves: 1, launches: 1 });
    await host.dispose();
  });

  it('launch pending 时作用域失效，句柄到达后只停止一次且不向插件返回', async () => {
    const gate = deferred<ReturnType<typeof stoppedProcess>>();
    const backendEntered = deferred<void>();
    let stops = 0;
    const currentScope = controlledScope();
    const host = createDesktopHost(
      { home: await tempHome(), userId: 'local' },
      {
        pluginCatalog: [catalog],
        processPolicy: {
          deployment,
          resolver: { resolve: async () => draft.executable },
          backend: {
            launch: () => {
              backendEntered.resolve();
              return gate.promise;
            },
          },
        },
      },
    );
    await createProcessGrantLedger(host.process.docs).issue(draft, 0);

    const launching = launchHostPluginProcess(host, { plugin, scope: currentScope.scope, launch });
    await backendEntered.promise;
    currentScope.invalidate();
    gate.resolve(
      stoppedProcess(async () => {
        stops += 1;
      }),
    );

    await expect(launching).resolves.toEqual({ ok: false, code: 'scope-expired' });
    await host.dispose();
    expect(stops).toBe(1);
  });

  it('backend launch 拒绝时撤掉 pending 登记与失效监听', async () => {
    const currentScope = controlledScope();
    const host = createDesktopHost(
      { home: await tempHome(), userId: 'local' },
      {
        pluginCatalog: [catalog],
        processPolicy: {
          deployment,
          resolver: { resolve: async () => draft.executable },
          backend: {
            launch: async () => {
              throw new Error('injected launch failure');
            },
          },
        },
      },
    );
    await createProcessGrantLedger(host.process.docs).issue(draft, 0);

    await expect(
      launchHostPluginProcess(host, {
        plugin,
        scope: currentScope.scope,
        launch,
      }),
    ).resolves.toEqual({ ok: false, code: 'backend-launch-failed' });
    expect(currentScope.listenerCount()).toBe(0);
    await host.dispose();
  });

  it('一个 stop 拒绝不阻断其他 owner 回收，且登记均在 finally 清除', async () => {
    const first = controlledScope();
    const second = controlledScope();
    const stops = [0, 0];
    let launched = 0;
    const host = createDesktopHost(
      { home: await tempHome(), userId: 'local' },
      {
        pluginCatalog: [catalog],
        processPolicy: {
          deployment,
          resolver: { resolve: async () => draft.executable },
          backend: {
            launch: async () => {
              const index = launched++;
              return stoppedProcess(async () => {
                stops[index] = (stops[index] ?? 0) + 1;
                if (index === 0) {
                  throw new Error('injected stop failure');
                }
              });
            },
          },
        },
      },
    );
    await createProcessGrantLedger(host.process.docs).issue(draft, 0);
    const firstLaunch = await launchHostPluginProcess(host, { plugin, scope: first.scope, launch });
    const secondLaunch = await launchHostPluginProcess(host, {
      plugin,
      scope: second.scope,
      launch,
    });
    if (!firstLaunch.ok || !secondLaunch.ok) {
      throw new Error('fixture launch failed');
    }

    await Promise.allSettled([
      firstLaunch.handle.stop(),
      firstLaunch.handle.stop(),
      secondLaunch.handle.stop(),
    ]);
    await host.dispose();
    expect(stops).toEqual([1, 1]);
    expect([first.listenerCount(), second.listenerCount()]).toEqual([0, 0]);
  });

  it('作用域失效与撤权交错时，同一进程句柄至多停止一次', async () => {
    const currentScope = controlledScope();
    let stops = 0;
    const host = createDesktopHost(
      { home: await tempHome(), userId: 'local' },
      {
        pluginCatalog: [catalog],
        processPolicy: {
          deployment,
          resolver: { resolve: async () => draft.executable },
          backend: {
            launch: async () =>
              stoppedProcess(async () => {
                stops += 1;
              }),
          },
        },
      },
    );
    await createProcessGrantLedger(host.process.docs).issue(draft, 0);
    const launched = await launchHostPluginProcess(host, {
      plugin,
      scope: currentScope.scope,
      launch,
    });
    if (!launched.ok) {
      throw new Error('fixture launch failed');
    }

    await Promise.all([
      Promise.resolve().then(() => currentScope.invalidate()),
      revokeHostProcessGrant(host, draft),
      launched.handle.stop(),
    ]);
    await host.dispose();
    expect(stops).toBe(1);
  });
});

import { describe, expect, it } from 'vitest';

import type { PluginDataScopeHandle, PluginIdentity, PluginProcessLaunch } from '@/index.js';
import { createPluginProcessAccessProvider } from '@/process-capability-provider.js';

const plugin = { id: 'fixture.process', version: '1.0.0', generation: 2 } as const;

function scopeOf(identity: PluginIdentity, id: string): PluginDataScopeHandle {
  return {
    assertActive() {
      return { plugin: identity, kind: 'run', id, epoch: 1 };
    },
    onInvalidate() {
      return () => undefined;
    },
  };
}

const launch = (cwdKind: PluginProcessLaunch['cwdKind']): PluginProcessLaunch => ({
  requestId: 'worker',
  executableId: 'server',
  args: [],
  inheritEnvKeys: [],
  cwdKind,
  network: false,
  gui: false,
  signals: ['terminate'],
  readyDeadlineMs: 1_000,
  health: 'process',
  restart: { maxAttempts: 0, windowMs: 60_000 },
  stdout: () => undefined,
  stderr: () => undefined,
});

describe('身份无关 process capability provider', () => {
  it('缺省零策略时不解析 workspace cwd，也不调用 launcher', async () => {
    let workspaceResolutions = 0;
    const scope = scopeOf(plugin, 'run-1');
    const access = createPluginProcessAccessProvider({
      workspaceRootOf: async () => {
        workspaceResolutions += 1;
        return '/trusted/workspace';
      },
    }).access(plugin, scope);

    await expect(
      access.launch({ ...launch('workspace'), cwdReference: access.workspaceCwd }),
    ).rejects.toThrow('默认拒绝');
    expect(workspaceResolutions).toBe(0);
  });

  it('workspace cwd 只由当前 run scope 的不可伪造引用延迟解析', async () => {
    const first = scopeOf(plugin, 'run-1');
    const second = scopeOf(plugin, 'run-2');
    let launches = 0;
    let resolved = 0;
    let launchedCwd: string | undefined;
    const provider = createPluginProcessAccessProvider({
      workspaceRootOf: async (identity) => {
        resolved += 1;
        return `/trusted/${identity.id}`;
      },
      launcher: async (request) => {
        launches += 1;
        launchedCwd = await request.resolveWorkspaceCwd?.();
        return {
          exited: Promise.resolve({ code: 0 }),
          write: async () => undefined,
          end: () => undefined,
          stop: async () => undefined,
        };
      },
    });
    const firstAccess = provider.access(plugin, first);
    const secondAccess = provider.access(plugin, second);

    await expect(
      secondAccess.launch({
        ...launch('workspace'),
        cwdReference: firstAccess.workspaceCwd,
      }),
    ).rejects.toThrow('workspace cwd 引用');
    expect({ launches, resolved }).toEqual({ launches: 0, resolved: 0 });

    await firstAccess.launch({
      ...launch('workspace'),
      cwdReference: firstAccess.workspaceCwd,
    });
    expect({ launches, resolved, launchedCwd }).toEqual({
      launches: 1,
      resolved: 1,
      launchedCwd: '/trusted/run-1',
    });
  });
});

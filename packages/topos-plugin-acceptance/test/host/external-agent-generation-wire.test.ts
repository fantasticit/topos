import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { dispatchControl } from '@/control.js';
import type { HostProcessPolicyOptions } from '@/host-process-policy-wire.js';
import type { ToposHost } from '@/host.js';
import { withHost } from '@host-test/support.js';
import {
  createProcessGrantLedger,
  type ProcessExecutableGrantDraftV1,
} from '@topos/plugin-node-api/node';
import type { PluginRuntimeCatalogEntry } from '@topos/plugin-runtime';

import {
  startOfficialPluginRuntimeFixture,
  type OfficialPluginRuntimeFixture,
} from '../fixtures/official-plugin-runtime.js';

const TEST_BINARY_DIGEST = `sha256:${'c'.repeat(64)}` as const;
const PROFILE = {
  id: 'fixture',
  name: 'Fixture',
  provider: 'gemini',
  command: 'gemini',
  enabled: true,
};

let plugins: OfficialPluginRuntimeFixture;

beforeAll(async () => {
  // 资料库是外部 Agent 的可选依赖（硬切 C3a）：与发行目录一致地装上，换代后才回到 active。
  plugins = await startOfficialPluginRuntimeFixture(
    // 可选依赖齐全时才是 active（团队插件提供成员运行时槽，缺席即 degraded）。
    new Set([
      '@topos/plugin-external-agent',
      '@topos/plugin-work',
      '@topos/plugin-artifact',
      '@topos/plugin-team',
      '@topos/plugin-subagent',
    ]),
  );
});

afterAll(async () => {
  await plugins?.dispose();
});

function ownerOf(catalog: readonly PluginRuntimeCatalogEntry[]): PluginRuntimeCatalogEntry {
  const owner = catalog.find((entry) =>
    entry.manifest.declares.controls.includes('external-agent.check'),
  );
  if (owner === undefined) {
    throw new Error('External Agent 未进入真实插件目录。');
  }
  return owner;
}

function grantOf(catalog: readonly PluginRuntimeCatalogEntry[]): ProcessExecutableGrantDraftV1 {
  const owner = ownerOf(catalog);
  const capability = owner.manifest.runtime.nativeCapabilities?.find(
    (candidate) => candidate.id === 'process' && candidate.requestId === 'external-profile-check',
  );
  const executable = capability?.executables.find((candidate) => candidate.id === 'gemini');
  if (capability === undefined || executable === undefined) {
    throw new Error('External Agent profile-check 的声明式进程清单不完整。');
  }
  return Object.freeze({
    version: 1,
    plugin: { id: owner.manifest.id, packageDigest: owner.digest as `sha256:${string}` },
    capability: 'process',
    requestId: capability.requestId,
    executableId: executable.id,
    executable: { source: 'system', path: '/fixture/gemini', sha256: TEST_BINARY_DIGEST },
    permissions: executable.permissions,
  } satisfies ProcessExecutableGrantDraftV1);
}

/** 子进程一直存活到被 stop；`alive` 是监督器视角的活跃子进程数。 */
function hangingBackend() {
  const state = { alive: 0, launched: 0 };
  const launch = async () => {
    state.alive += 1;
    state.launched += 1;
    let exit!: (value: { code: number | null }) => void;
    const exited = new Promise<{ code: number | null }>((resolve) => {
      exit = resolve;
    });
    let stopped = false;
    return {
      exited,
      async write() {},
      end() {},
      async stop() {
        if (!stopped) {
          stopped = true;
          state.alive -= 1;
          exit({ code: null });
        }
      },
    };
  };
  return { state, launch };
}

function policyOf(
  catalog: readonly PluginRuntimeCatalogEntry[],
  launch: ReturnType<typeof hangingBackend>['launch'],
): HostProcessPolicyOptions {
  const grant = grantOf(catalog);
  return {
    deployment: {
      version: 1,
      executables: [
        {
          plugin: grant.plugin,
          requestId: grant.requestId,
          executableId: grant.executableId,
          source: grant.executable.source,
          permissions: grant.permissions,
        },
      ],
    },
    resolver: { resolve: async () => grant.executable },
    backend: { launch },
  };
}

/** 以墙钟为界轮询：等的是子进程拉起所经的异步 IO，轮次数随负载变化，不能拿固定轮数当预算。 */
async function waitUntil(predicate: () => boolean, budgetMs = 20_000): Promise<void> {
  const deadline = Date.now() + budgetMs;
  while (!predicate()) {
    if (Date.now() > deadline) {
      throw new Error('等待条件成立超时。');
    }
    await new Promise<void>((resolve) => setTimeout(resolve, 2));
  }
}

function call(host: ToposHost, method: string, params: Record<string, unknown>) {
  return dispatchControl(host, {
    jsonrpc: '2.0',
    id: method,
    method: 'plugin.call',
    params: { pluginId: ownerOf(plugins.host.catalog).manifest.id, method, params },
  });
}

function setEnabled(host: ToposHost, enabled: boolean) {
  return dispatchControl(host, {
    jsonrpc: '2.0',
    id: `capability-${String(enabled)}`,
    method: 'plugin.set-enabled',
    params: { pluginId: '@topos/plugin-external-agent', enabled },
  });
}

describe('External Agent 后台服务与 control 的换代 Wire', () => {
  it('停用/启用两轮：在途检查被排空并报告结果未知，旧代子进程全部回收，新代服务接管', async () => {
    const backend = hangingBackend();
    await withHost(
      async (host) => {
        await createProcessGrantLedger(host.process.docs).issue(grantOf(plugins.host.catalog), 0);
        expect(await call(host, 'external-agent.upsert', { profile: PROFILE })).toHaveProperty(
          'result',
        );
        const generations = new Set<number>();

        for (let round = 1; round <= 2; round += 1) {
          generations.add(
            plugins.host.registry
              .activePlugins()
              .find((plugin) => plugin.id === ownerOf(plugins.host.catalog).manifest.id)!
              .generation,
          );
          const checking = call(host, 'external-agent.check', { id: PROFILE.id });
          await waitUntil(() => backend.state.alive === 1);

          expect(await setEnabled(host, false)).toHaveProperty('result');
          expect(backend.state.alive).toBe(0);
          expect(ownerOf(plugins.host.catalog).state).toBe('disabled');
          await expect(checking).resolves.toMatchObject({
            error: { data: { code: 'PLUGIN_CONTROL_OUTCOME_UNKNOWN' } },
          });

          expect(await setEnabled(host, true)).toHaveProperty('result');
          expect(ownerOf(plugins.host.catalog).state).toBe('active');
        }

        expect(backend.state.launched).toBe(2);
        expect(generations.size).toBe(2);
        expect(backend.state.alive).toBe(0);
      },
      {
        pluginCatalog: plugins.host.catalog,
        pluginContributions: plugins.host.registry,
        pluginActivationControl: plugins.host,
        processPolicy: policyOf(plugins.host.catalog, backend.launch),
      },
    );
  }, 60_000);
});

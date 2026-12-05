import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { dispatchControl } from '@/control.js';
import type { HostProcessPolicyOptions } from '@/host-process-policy-wire.js';
import type { ToposHost } from '@/host.js';
import { createPluginTopicSession } from '@/plugin-topic-session.js';
import type { PluginTopicServerFrame } from '@/plugin-topic-wire.js';
import { withHost as platformWithHost } from '@host-test/support.js';
import {
  createProcessGrantLedger,
  type ProcessExecutableGrantDraftV1,
} from '@topos/plugin-node-api/node';
import type { PluginRuntimeCatalogEntry } from '@topos/plugin-runtime';

import { EXTERNAL_AGENT_OWNER } from '../fixtures/external-engine-submit.js';
import {
  startOfficialPluginRuntimeFixture,
  type OfficialPluginRuntimeFixture,
} from '../fixtures/official-plugin-runtime.js';

const METHODS = [
  'local-engines.check',
  // 设置页行内登录（切片 B）。
  'local-engines.login.start',
  'local-engines.login.status',
  'local-engines.login.cancel',
  'local-engines.readiness',
  // 两款整会话引擎的列模型方法（清单 `sessionEngines[].models`）。
  'local-engines.engines.codex.models',
  'local-engines.engines.claude.models',
  // Codex 与 Claude Code 额度读取（清单 `sessionEngines[].quota`）。
  'local-engines.engines.codex.quota',
  'local-engines.engines.claude.quota',
  // 上一轮撞了账号用量上限的登记（切片 C4-1，恢复行读）。
  'local-engines.usage-limit',
  'local-engines.list',
] as const;

const TASKS_TOPIC = 'local-engines.tasks.changed';
const CODEX_PROFILE = 'engine:codex';

const MISSING_PROCESS = Object.freeze({
  exited: Promise.resolve({ code: null, error: 'spawn ENOENT' }),
  async write() {},
  end() {},
  async stop() {},
});
const TEST_BINARY_DIGEST = `sha256:${'b'.repeat(64)}` as const;

let plugins: OfficialPluginRuntimeFixture;

beforeAll(async () => {
  plugins = await startOfficialPluginRuntimeFixture(
    new Set([EXTERNAL_AGENT_OWNER, '@topos/plugin-work']),
  );
});

afterAll(async () => {
  await plugins?.dispose();
});

function withHost(
  run: (host: ToposHost) => Promise<void>,
  catalog = plugins.host.catalog,
): Promise<void> {
  return platformWithHost(run, {
    pluginCatalog: catalog,
    pluginContributions: plugins.host.registry,
    processPolicy: profileCheckProcessPolicy(catalog),
  });
}

function ownerEntry(catalog: readonly PluginRuntimeCatalogEntry[]) {
  return catalog.find((entry) => entry.manifest.id === EXTERNAL_AGENT_OWNER);
}

function profileCheckGrant(
  catalog: readonly PluginRuntimeCatalogEntry[],
): ProcessExecutableGrantDraftV1 {
  const owner = ownerEntry(catalog);
  const capability = owner?.manifest.runtime.nativeCapabilities?.find(
    (candidate) => candidate.id === 'process' && candidate.requestId === 'local-engines-check',
  );
  const executable = capability?.executables.find((candidate) => candidate.id === 'codex');
  if (owner === undefined || capability === undefined || executable === undefined) {
    throw new Error('检查请求的声明式进程清单不完整。');
  }
  return Object.freeze({
    version: 1,
    plugin: { id: owner.manifest.id, packageDigest: owner.digest as `sha256:${string}` },
    capability: 'process',
    requestId: capability.requestId,
    executableId: executable.id,
    executable: { source: 'system', path: '/missing/codex', sha256: TEST_BINARY_DIGEST },
    permissions: executable.permissions,
  } satisfies ProcessExecutableGrantDraftV1);
}

/** 清单里检查请求 Codex 的授权绑定方式，部署上限照抄（与发行上限一致）。 */
function profileCheckBinding(catalog: readonly PluginRuntimeCatalogEntry[]) {
  const executable = ownerEntry(catalog)
    ?.manifest.runtime.nativeCapabilities?.find(
      (candidate) => candidate.id === 'process' && candidate.requestId === 'local-engines-check',
    )
    ?.executables.find((candidate) => candidate.id === 'codex');
  return executable?.source === 'system' ? executable.binding : undefined;
}

function profileCheckProcessPolicy(
  catalog: readonly PluginRuntimeCatalogEntry[],
): HostProcessPolicyOptions {
  const grant = profileCheckGrant(catalog);
  const binding = profileCheckBinding(catalog);
  return {
    deployment: {
      version: 1,
      executables: [
        {
          plugin: grant.plugin,
          requestId: grant.requestId,
          executableId: grant.executableId,
          source: grant.executable.source,
          ...(binding === undefined ? {} : { binding }),
          permissions: grant.permissions,
        },
      ],
    },
    resolver: { resolve: async () => grant.executable },
    backend: { launch: async () => MISSING_PROCESS },
  };
}

function ownerId(): string {
  const owner = ownerEntry(plugins.host.catalog);
  if (owner === undefined) {
    throw new Error('本机编程助手插件未进入真实插件目录。');
  }
  expect(owner.manifest.declares.controls).toEqual(METHODS);
  expect(owner.manifest.declares.topics).toEqual([TASKS_TOPIC]);
  return owner.manifest.id;
}

async function waitUntil(predicate: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (predicate()) {
      return;
    }
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
  throw new Error('等待插件主题状态超时。');
}

function pluginCall(host: ToposHost, method: string, params: Record<string, unknown> = {}) {
  return dispatchControl(host, {
    jsonrpc: '2.0',
    id: method,
    method: 'plugin.call',
    params: { pluginId: ownerId(), method, params },
  });
}

describe('本机编程助手控制面装配', () => {
  it('真实目录中的 owner 兑现控制方法，检查结论落盘，这些方法都不是宿主顶层 RPC', async () => {
    await withHost(async (host) => {
      await host.createWorkspace('workspace-a', '工作区 A');
      host.selectWorkspace('workspace-a');
      expect(await pluginCall(host, 'local-engines.list')).toMatchObject({
        result: {
          profiles: expect.arrayContaining([expect.objectContaining({ id: CODEX_PROFILE })]),
        },
      });
      await createProcessGrantLedger(host.process.docs).issue(
        profileCheckGrant(plugins.host.catalog),
        0,
      );
      expect(await pluginCall(host, 'local-engines.check', { id: CODEX_PROFILE })).toMatchObject({
        result: { profileId: CODEX_PROFILE, state: 'not-installed' },
      });
      expect(await pluginCall(host, 'local-engines.list')).toMatchObject({
        result: {
          checks: [expect.objectContaining({ profileId: CODEX_PROFILE, state: 'not-installed' })],
        },
      });
      for (const params of [{}, { id: '  ' }]) {
        expect(await pluginCall(host, 'local-engines.check', params)).toMatchObject({
          error: { code: -32602, data: { code: 'INVALID_PARAMS' } },
        });
      }

      for (const method of METHODS) {
        expect(
          await dispatchControl(host, {
            jsonrpc: '2.0',
            id: `top-level-${method}`,
            method,
            params: {},
          }),
        ).toMatchObject({ error: { code: -32601, data: { code: 'UNKNOWN_METHOD' } } });
      }
    });
  });

  it('上一版插件包下签发的检查授权在升级后照样放行（入口绑定），不落进需要授权', async () => {
    await withHost(async (host) => {
      await host.createWorkspace('workspace-a', '工作区 A');
      host.selectWorkspace('workspace-a');
      const current = profileCheckGrant(plugins.host.catalog);
      await createProcessGrantLedger(host.process.docs).issue(
        { ...current, plugin: { ...current.plugin, packageDigest: `sha256:${'0'.repeat(64)}` } },
        0,
      );

      // 后端交回「程序不存在」：走到了启动这一步，授权本身放行了。
      expect(await pluginCall(host, 'local-engines.check', { id: CODEX_PROFILE })).toMatchObject({
        result: { profileId: CODEX_PROFILE, state: 'not-installed' },
      });
    });
  });

  it('owner 停用与撤销后 plugin.call 均不可用', async () => {
    const disabledCatalog = plugins.host.catalog.map((entry) =>
      entry.manifest.id === EXTERNAL_AGENT_OWNER ? { ...entry, state: 'disabled' as const } : entry,
    );
    await withHost(async (host) => {
      expect(
        await pluginCall(host, 'local-engines.engines.codex.quota', { engineId: 'codex' }),
      ).toMatchObject({
        error: { code: -32000, data: { code: 'PLUGIN_DISABLED' } },
      });
    }, disabledCatalog);

    const activeCatalog = plugins.host.catalog.map((entry) => ({ ...entry }));
    await withHost(async (host) => {
      const sent: PluginTopicServerFrame[] = [];
      const topics = createPluginTopicSession(host, (frame) => sent.push(frame));
      topics.handle({
        type: 'plugin-subscribe',
        requestId: 'local-engines-tasks',
        pluginId: ownerId(),
        topic: TASKS_TOPIC,
      });
      await waitUntil(() => sent.some((frame) => frame.type === 'plugin-subscription-opened'));

      await plugins.host.revoke();
      await waitUntil(() =>
        sent.some(
          (frame) =>
            frame.type === 'plugin-subscription-closed' && frame.code === 'plugin-unavailable',
        ),
      );
      expect(
        await pluginCall(host, 'local-engines.engines.codex.quota', { engineId: 'codex' }),
      ).toMatchObject({
        error: { code: -32000, data: { code: 'PLUGIN_CONTROL_UNAVAILABLE' } },
      });
      expect(sent.at(-1)).toMatchObject({
        type: 'plugin-subscription-closed',
        code: 'plugin-unavailable',
      });
      await topics.close();
    }, activeCatalog);
  });
});

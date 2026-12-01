import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { dispatchControl } from '@/control.js';
import type { HostProcessPolicyOptions } from '@/host-process-policy-wire.js';
import type { ToposHost } from '@/host.js';
import { createPluginTopicSession } from '@/plugin-topic-session.js';
import type { PluginTopicServerFrame } from '@/plugin-topic-wire.js';
import { withHost as platformWithHost } from '@host-test/support.js';
import { bindExternalSession } from '@topos/plugin-external-agent';
import {
  createProcessGrantLedger,
  type ProcessExecutableGrantDraftV1,
} from '@topos/plugin-node-api/node';
import type { PluginRuntimeCatalogEntry } from '@topos/plugin-runtime';

import {
  startOfficialPluginRuntimeFixture,
  type OfficialPluginRuntimeFixture,
} from '../fixtures/official-plugin-runtime.js';

const METHODS = [
  'external-agent.list',
  'external-agent.upsert',
  'external-agent.remove',
  'external-agent.context-policy',
  'external-agent.incremental-context',
  'external-agent.binding',
  'external-agent.session.bind',
  'external-agent.tasks',
  'external-agent.inspect',
  'external-agent.logs',
  'external-agent.input',
  'external-agent.cancel',
  'external-agent.diff',
  'external-agent.merge',
  'external-agent.read-conversation',
  'external-agent.resume-pending',
  'external-agent.handoffs-pause',
  'external-agent.continuation-pause',
  'external-agent.monitor',
  'external-agent.check',
  // `@` 派发已删（D01），但同伴插件仍经 peers 用它挑执行者，方法保留。
  'external-agent.mentions.list',
  'external-agent.readiness',
  // P1-e：两款整会话引擎的列模型方法（清单 `sessionEngines[].models`）。
  'external-agent.engines.codex.models',
  'external-agent.engines.claude.models',
  // P2-9 / P2-10：Codex 与 Claude Code 额度读取（清单 `sessionEngines[].quota`）。
  'external-agent.engines.codex.quota',
  'external-agent.engines.claude.quota',
] as const;

const MONITOR_TOPIC = 'external-agent.monitor.changed';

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
    new Set(['@topos/plugin-external-agent', '@topos/plugin-work']),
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

function profileCheckGrant(
  catalog: readonly PluginRuntimeCatalogEntry[],
): ProcessExecutableGrantDraftV1 {
  const owner = catalog.find((entry) =>
    entry.manifest.declares.controls.includes('external-agent.check'),
  );
  const capability = owner?.manifest.runtime.nativeCapabilities?.find(
    (candidate) => candidate.id === 'process' && candidate.requestId === 'external-profile-check',
  );
  const executable = capability?.executables.find((candidate) => candidate.id === 'gemini');
  if (owner === undefined || capability === undefined || executable === undefined) {
    throw new Error('External Agent profile-check 的声明式进程清单不完整。');
  }
  return Object.freeze({
    version: 1,
    plugin: { id: owner.manifest.id, packageDigest: owner.digest as `sha256:${string}` },
    capability: 'process',
    requestId: capability.requestId,
    executableId: executable.id,
    executable: { source: 'system', path: '/missing/gemini', sha256: TEST_BINARY_DIGEST },
    permissions: executable.permissions,
  } satisfies ProcessExecutableGrantDraftV1);
}

function profileCheckProcessPolicy(
  catalog: readonly PluginRuntimeCatalogEntry[],
): HostProcessPolicyOptions {
  const grant = profileCheckGrant(catalog);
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
    backend: { launch: async () => MISSING_PROCESS },
  };
}

function ownerId(): string {
  const owner = plugins.host.catalog.find((entry) =>
    entry.manifest.declares.controls.includes('external-agent.list'),
  );
  if (owner === undefined) {
    throw new Error('External Agent control 未进入真实插件目录。');
  }
  expect(owner.manifest.declares.controls).toEqual(METHODS);
  expect(owner.manifest.declares.topics).toEqual([MONITOR_TOPIC]);
  return owner.manifest.id;
}

async function waitUntil(predicate: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (predicate()) {
      return;
    }
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
  throw new Error('等待 External Agent 主题状态超时。');
}

function pluginCall(host: ToposHost, method: string, params: Record<string, unknown> = {}) {
  return dispatchControl(host, {
    jsonrpc: '2.0',
    id: method,
    method: 'plugin.call',
    params: { pluginId: ownerId(), method, params },
  });
}

describe('External Agent 配置控制面装配', () => {
  it('真实目录中的 owner 兑现控制方法，绑定按工作区隔离且旧顶层 RPC 全部退役', async () => {
    await withHost(async (host) => {
      await host.createWorkspace('workspace-a', '工作区 A');
      await host.createWorkspace('workspace-b', '工作区 B');
      host.selectWorkspace('workspace-a');
      expect(
        await pluginCall(host, 'external-agent.binding', {
          workspaceId: 'workspace-a',
          sessionId: 'missing',
        }),
      ).toMatchObject({ result: null });
      expect(
        await dispatchControl(host, {
          jsonrpc: '2.0',
          id: 'create-external-session',
          method: 'session.create',
          params: {
            workspaceId: 'workspace-a',
            sessionId: 'engine',
            engine: { agent: 'codex', project: host.process.home },
          },
        }),
      ).toHaveProperty('result');
      // 宿主的建会话不再认识执行引擎：旧 `engine` 参数一个字节都不落成绑定。
      expect(
        await pluginCall(host, 'external-agent.binding', { sessionId: 'engine' }),
      ).toMatchObject({ result: null });
      expect(
        await pluginCall(host, 'external-agent.session.bind', {
          sessionId: 'engine',
          agent: 'codex',
          project: host.process.home,
        }),
      ).toMatchObject({ result: { sessionId: 'engine', workspaceId: 'workspace-a' } });
      expect(
        await pluginCall(host, 'external-agent.binding', { sessionId: 'engine' }),
      ).toMatchObject({
        result: {
          engine: 'external',
          agent: 'codex',
          workspaceId: 'workspace-a',
          sessionId: 'engine',
        },
      });
      await bindExternalSession(host.process.docs, {
        engine: 'external',
        userId: host.userId,
        workspaceId: 'workspace-a',
        sessionId: 'shared',
        agent: 'codex',
        project: '/workspace-a',
      });
      await bindExternalSession(host.process.docs, {
        engine: 'external',
        userId: host.userId,
        workspaceId: 'workspace-b',
        sessionId: 'shared',
        agent: 'claude',
        project: '/workspace-b',
      });
      expect(
        await pluginCall(host, 'external-agent.binding', {
          workspaceId: 'workspace-b',
          sessionId: 'shared',
        }),
      ).toMatchObject({
        result: { agent: 'claude', workspaceId: 'workspace-b', sessionId: 'shared' },
      });
      const profile = {
        id: 'fixture',
        name: 'Fixture',
        provider: 'gemini',
        command: 'gemini',
        enabled: true,
      };
      expect(await pluginCall(host, 'external-agent.upsert', { profile })).toHaveProperty('result');
      expect(
        await pluginCall(host, 'external-agent.context-policy', {
          policy: { enabled: true, warnRatio: 0.7, rotateRatio: 0.85, maxTurns: 3 },
        }),
      ).toHaveProperty('result');
      expect(
        await pluginCall(host, 'external-agent.incremental-context', { enabled: false }),
      ).toHaveProperty('result');
      expect(await pluginCall(host, 'external-agent.list')).toMatchObject({
        result: {
          profiles: expect.arrayContaining([profile]),
          continuation: { enabled: true, warnRatio: 0.7, rotateRatio: 0.85, maxTurns: 3 },
          incrementalContext: false,
        },
      });
      expect(
        await pluginCall(host, 'external-agent.monitor', { workspaceId: 'workspace-a' }),
      ).toMatchObject({
        result: { epoch: expect.any(String), version: 0, reset: true, items: [], total: 0 },
      });
      await createProcessGrantLedger(host.process.docs).issue(
        profileCheckGrant(plugins.host.catalog),
        0,
      );
      const checked = await pluginCall(host, 'external-agent.check', { id: profile.id });
      expect(checked).toMatchObject({
        result: { profileId: profile.id, state: 'not-installed' },
      });
      expect(await pluginCall(host, 'external-agent.list')).toMatchObject({
        result: {
          checks: [expect.objectContaining({ profileId: profile.id, state: 'not-installed' })],
        },
      });
      for (const params of [{}, { id: '  ' }]) {
        expect(await pluginCall(host, 'external-agent.remove', params)).toMatchObject({
          error: { code: -32602, data: { code: 'INVALID_PARAMS' } },
        });
      }
      expect(await pluginCall(host, 'external-agent.remove', { id: profile.id })).toHaveProperty(
        'result',
      );

      for (const method of METHODS) {
        expect(
          await dispatchControl(host, {
            jsonrpc: '2.0',
            id: `legacy-${method}`,
            method,
            params: ['external-agent.binding', 'external-agent.tasks'].includes(method)
              ? { workspaceId: 'workspace-a', sessionId: 'engine' }
              : {},
          }),
        ).toMatchObject({ error: { code: -32601, data: { code: 'UNKNOWN_METHOD' } } });
      }
    });
  });

  it('owner 停用与撤销后 plugin.call 均不可用', async () => {
    const disabledCatalog = plugins.host.catalog.map((entry) =>
      entry.manifest.declares.controls.includes('external-agent.list')
        ? { ...entry, state: 'disabled' as const }
        : entry,
    );
    await withHost(async (host) => {
      expect(
        await pluginCall(host, 'external-agent.read-conversation', {
          sessionId: 'owner',
          workspaceId: 'workspace-a',
          taskId: 'task-a',
        }),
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
        requestId: 'external-monitor',
        pluginId: ownerId(),
        topic: MONITOR_TOPIC,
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
        await pluginCall(host, 'external-agent.continuation-pause', {
          sessionId: 'owner',
          workspaceId: 'workspace-a',
          taskId: 'task-a',
          paused: true,
        }),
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

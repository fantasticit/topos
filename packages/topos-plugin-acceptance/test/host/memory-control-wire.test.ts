import { createPluginPeerAccess } from '@topos/plugin-runtime';
import { invokePeerControl } from '@/plugin-call-rpc.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { MEMORY_ORGANIZER_MODEL_SLOT } from '@topos/plugin-memory';
import { dispatchControl } from '@/control.js';
import type { ToposHost } from '@/host.js';

import {
  assignModel,
  provisionModel,
  openWorkspace,
  withHost as platformWithHost,
} from '@host-test/support.js';

import {
  startOfficialPluginRuntimeFixture,
  type OfficialPluginRuntimeFixture,
} from '../fixtures/official-plugin-runtime.js';

const METHODS = [
  'memory.list',
  'memory.create',
  'memory.update',
  'memory.remove',
  'memory.history',
  'memory.search',
  'memory.proposals.list',
  'memory.proposals.accept',
  'memory.proposals.reject',
  'memory.settings.get',
  'memory.settings.update',
  'memory.instances.bind',
  'memory.instances.bound',
  'memory.instances.list',
  'memory.instances.create',
  'memory.instances.update',
  'memory.instances.remove',
  'memory.instances.background.get',
  'memory.instances.background.update',
] as const;

let plugins: OfficialPluginRuntimeFixture;

beforeAll(async () => {
  plugins = await startOfficialPluginRuntimeFixture(
    new Set([
      '@topos/plugin-memory',
      '@topos/plugin-work',
      '@topos/plugin-team',
      '@topos/plugin-subagent',
      '@topos/plugin-companions',
    ]),
  );
});

afterAll(async () => {
  await plugins?.dispose();
});

function withHost(run: (host: ToposHost) => Promise<void>): Promise<void> {
  return platformWithHost(run, {
    pluginCatalog: plugins.host.catalog,
    pluginContributions: plugins.host.registry,
  });
}

function ownerId(): string {
  const owner = plugins.host.catalog.find((entry) =>
    entry.manifest.declares.controls.includes('memory.list'),
  );
  if (owner === undefined) {
    throw new Error('Memory control 未进入真实插件目录。');
  }
  expect(owner.manifest.declares.controls).toEqual(METHODS);
  return owner.manifest.id;
}

async function pluginCall(
  host: ToposHost,
  method: string,
  params: Record<string, unknown>,
  id: string,
): Promise<Awaited<ReturnType<typeof dispatchControl>>> {
  return dispatchControl(host, {
    jsonrpc: '2.0',
    id,
    method: 'plugin.call',
    params: { pluginId: ownerId(), method, params },
  });
}

function resultOf(reply: Awaited<ReturnType<typeof dispatchControl>>): unknown {
  return 'result' in reply ? reply.result : null;
}

function storageKey(id: string): string {
  const encoded = [...new TextEncoder().encode(id)]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
  return `id-${encoded}`;
}

function proposal(id: string, text: string, at: number): string {
  return `${JSON.stringify({
    schemaVersion: 1,
    id,
    operation: 'add',
    suggested: { scope: 'workspace', text },
    reason: '验收候选',
    source: {
      sessionId: 'wire-session',
      runId: 'wire-run',
      fromSeq: 1,
      toSeq: 1,
      promptVersion: 'memory-organizer/1',
    },
    status: 'pending',
    createdAt: at,
    updatedAt: at,
  })}\n`;
}

describe('Memory 插件控制面装配', () => {
  it('公开控制经真实目录兑现，旧路由全部拒绝', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      const workspace = await host.workspaceOf('w1');
      const createdReply = await pluginCall(
        host,
        'memory.create',
        { scope: 'workspace', text: '当前工程使用 pnpm', recall: 'always' },
        'create',
      );
      const created = resultOf(createdReply) as { readonly id: string; readonly revision: number };
      expect(createdReply).toMatchObject({ result: { revision: 1, source: 'user' } });
      await host.process.docs.write(
        `${workspace.scope.paths.dataDir('memory')}/records/${storageKey('bad')}.json`,
        '{',
      );
      expect(
        resultOf(
          await pluginCall(
            host,
            'memory.list',
            { scope: 'workspace', includeProblems: true },
            'list',
          ),
        ),
      ).toEqual({
        records: [created],
        problems: [expect.objectContaining({ code: 'corrupt-record' })],
      });

      const updated = resultOf(
        await pluginCall(
          host,
          'memory.update',
          {
            scope: 'workspace',
            id: created.id,
            expectedRevision: 1,
            text: '当前工程使用 pnpm build',
          },
          'update',
        ),
      );
      expect(updated).toMatchObject({ revision: 2, text: '当前工程使用 pnpm build' });
      const conflict = await pluginCall(
        host,
        'memory.update',
        {
          scope: 'workspace',
          id: created.id,
          expectedRevision: 1,
          text: '过期覆盖',
        },
        'conflict',
      );
      expect(conflict).toMatchObject({
        error: { code: -32602, data: { code: 'MEMORY_REVISION_CONFLICT' } },
      });
      expect(
        resultOf(
          await pluginCall(
            host,
            'memory.search',
            { scope: 'workspace', query: 'pnpm build' },
            'search',
          ),
        ),
      ).toEqual([updated]);
      expect(
        resultOf(
          await pluginCall(
            host,
            'memory.history',
            { scope: 'workspace', id: created.id },
            'history',
          ),
        ),
      ).toMatchObject({ revisions: [{ operation: 'add' }, { operation: 'update' }], problems: [] });
      expect(
        resultOf(
          await pluginCall(
            host,
            'memory.remove',
            { scope: 'workspace', id: created.id, expectedRevision: 2 },
            'remove',
          ),
        ),
      ).toEqual({ removed: true });

      const proposalDir = `${workspace.scope.paths.dataDir('memory')}/proposals`;
      await host.process.docs.write(
        `${proposalDir}/${storageKey('accept-me')}.json`,
        proposal('accept-me', '接受后写入', 1),
      );
      await host.process.docs.write(
        `${proposalDir}/${storageKey('reject-me')}.json`,
        proposal('reject-me', '拒绝后不得写入', 2),
      );
      const proposals = resultOf(
        await pluginCall(host, 'memory.proposals.list', { status: 'pending' }, 'proposals'),
      ) as { readonly proposals: readonly { readonly id: string }[] };
      expect(proposals.proposals.map((item) => item.id).sort()).toEqual(['accept-me', 'reject-me']);
      expect(
        resultOf(await pluginCall(host, 'memory.proposals.accept', { id: 'accept-me' }, 'accept')),
      ).toMatchObject({ id: 'accept-me', status: 'accepted' });
      expect(
        resultOf(await pluginCall(host, 'memory.proposals.reject', { id: 'reject-me' }, 'reject')),
      ).toMatchObject({ id: 'reject-me', status: 'rejected' });
      expect(resultOf(await pluginCall(host, 'memory.settings.get', {}, 'settings-get'))).toEqual({
        proposalFormation: false,
        proposalFormationBlockedReason: expect.any(String),
      });
      await provisionModel(host);
      await assignModel(host, MEMORY_ORGANIZER_MODEL_SLOT.key, 'p1');
      expect(
        resultOf(
          await pluginCall(
            host,
            'memory.settings.update',
            { proposalFormation: true },
            'settings-update',
          ),
        ),
      ).toMatchObject({ proposalFormation: true, proposalFormationBlockedReason: null });

      for (const method of METHODS) {
        const legacyReply = await dispatchControl(host, {
          jsonrpc: '2.0',
          id: `legacy-${method}`,
          method,
          params: {},
        });
        expect(legacyReply).toMatchObject({
          error: { code: -32601, data: { code: 'UNKNOWN_METHOD' } },
        });
      }
    });
  });

  it('停用的 owner 与未声明方法经通用路由返回稳定错误', async () => {
    await withHost(async (host) => {
      expect(await pluginCall(host, 'memory.unknown', {}, 'unknown')).toMatchObject({
        error: { code: -32601, data: { code: 'PLUGIN_CONTROL_UNDECLARED' } },
      });
    });

    const disabledCatalog = plugins.host.catalog.map((entry) =>
      entry.manifest.declares.controls.includes('memory.list')
        ? { ...entry, state: 'disabled' as const }
        : entry,
    );
    await platformWithHost(
      async (host) => {
        for (const method of METHODS) {
          expect(
            await pluginCall(host, method, { scope: 'user' }, `disabled-${method}`),
          ).toMatchObject({
            error: { data: { code: 'PLUGIN_DISABLED' } },
          });
        }
      },
      { pluginCatalog: disabledCatalog, pluginContributions: plugins.host.registry },
    );
  });

  it('实例控制只经认证 peer 兑现，界面伪造来源被拒绝且实例互相隔离', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      const registry = plugins.host.registry;
      const caller = registry.activePlugins().find((one) => one.id === '@topos/plugin-companions')!;
      expect(caller).toBeDefined();
      const peers = createPluginPeerAccess({
        registry,
        caller,
        invoke: (record, method, params, signal, identity) =>
          invokePeerControl(host, record, method, params, signal, identity),
      });
      const scope = { kind: 'instance', owner: caller.id, instanceId: 'wire-a' };
      const call = (method: string, params: Record<string, unknown> = {}) =>
        peers.call(ownerId(), method, { workspaceId: 'w1', scope, ...params });
      for (const method of METHODS.filter((one) => one.startsWith('memory.instances.'))) {
        expect(
          await pluginCall(host, method, { workspaceId: 'w1', scope, peerCaller: caller }, method),
        ).toMatchObject({
          error: { code: -32601, data: { code: 'PLUGIN_CONTROL_PEER_ONLY' } },
        });
        await expect(
          call(method, { scope: { ...scope, owner: 'other-owner' } }),
        ).rejects.toMatchObject({
          code: 'INSTANCE_SCOPE_FORBIDDEN',
        });
      }
      expect(await call('memory.instances.bind', { sessionId: 'wire-a-session' })).toEqual({
        scope,
        sessionId: 'wire-a-session',
      });
      await expect(
        call('memory.instances.bind', {
          scope: { ...scope, instanceId: 'wire-b' },
          sessionId: 'wire-a-session',
        }),
      ).rejects.toMatchObject({ code: 'INSTANCE_SCOPE_CONFLICT' });
      // 只读核对：绑定到自己这个实例答是；别的实例、没绑定的会话答否。
      expect(await call('memory.instances.bound', { sessionId: 'wire-a-session' })).toEqual({
        bound: true,
      });
      expect(
        await call('memory.instances.bound', {
          scope: { ...scope, instanceId: 'wire-b' },
          sessionId: 'wire-a-session',
        }),
      ).toEqual({ bound: false });
      expect(await call('memory.instances.bound', { sessionId: 'unbound-session' })).toEqual({
        bound: false,
      });
      const created = (await call('memory.instances.create', { text: '实例独立约定' })) as {
        id: string;
        revision: number;
      };
      expect(created).toMatchObject({ revision: 1 });
      const updated = await call('memory.instances.update', {
        id: created.id,
        expectedRevision: 1,
        text: '修订后的实例约定',
      });
      expect(updated).toMatchObject({ id: created.id, revision: 2, text: '修订后的实例约定' });
      expect(await call('memory.instances.list')).toEqual([updated]);
      expect(
        await call('memory.instances.list', { scope: { ...scope, instanceId: 'wire-b' } }),
      ).toEqual([]);
      expect(
        await call('memory.instances.update', {
          scope: { ...scope, instanceId: 'wire-b' },
          id: created.id,
          expectedRevision: 2,
          text: '跨实例覆盖',
        }),
      ).toBeNull();
      await expect(
        call('memory.instances.remove', { id: created.id, expectedRevision: 1 }),
      ).rejects.toMatchObject({ code: 'revision-conflict' });
      expect(await call('memory.instances.list')).toEqual([updated]);
      expect(await call('memory.instances.background.get')).toEqual({ text: '' });
      expect(await call('memory.instances.background.update', { text: '用户共享背景' })).toEqual({
        saved: true,
      });
      expect(await call('memory.instances.background.get')).toMatchObject({ text: '用户共享背景' });
      expect(
        await call('memory.instances.remove', { id: created.id, expectedRevision: 2 }),
      ).toEqual({ removed: true });
      expect(await call('memory.instances.list')).toEqual([]);
    });
  });

  it('模型缺失时拒绝启用，绑定后可启用，解绑后提示缺口且仍可关闭', async () => {
    await withHost(async (host) => {
      expect(
        await pluginCall(host, 'memory.settings.update', { proposalFormation: true }, 'missing'),
      ).toMatchObject({ error: { data: { code: 'MEMORY_ORGANIZER_UNAVAILABLE' } } });
      expect(resultOf(await pluginCall(host, 'memory.settings.get', {}, 'read'))).toMatchObject({
        proposalFormation: false,
        proposalFormationBlockedReason: expect.any(String),
      });
      await provisionModel(host);
      await assignModel(host, MEMORY_ORGANIZER_MODEL_SLOT.key, 'p1');
      expect(
        resultOf(
          await pluginCall(host, 'memory.settings.update', { proposalFormation: true }, 'enable'),
        ),
      ).toEqual({ proposalFormation: true, proposalFormationBlockedReason: null });
      await assignModel(host, MEMORY_ORGANIZER_MODEL_SLOT.key, null);
      expect(resultOf(await pluginCall(host, 'memory.settings.get', {}, 'unbound'))).toMatchObject({
        proposalFormation: true,
        proposalFormationBlockedReason: expect.any(String),
      });
      expect(
        resultOf(
          await pluginCall(host, 'memory.settings.update', { proposalFormation: false }, 'disable'),
        ),
      ).toMatchObject({ proposalFormation: false });
    });
  });

  it('执行能力未安装时，已绑定整理模型也不能启用候选生成', async () => {
    await platformWithHost(
      async (host) => {
        await provisionModel(host);
        await assignModel(host, MEMORY_ORGANIZER_MODEL_SLOT.key, 'p1');
        expect(
          await pluginCall(
            host,
            'memory.settings.update',
            { proposalFormation: true },
            'missing-executor',
          ),
        ).toMatchObject({ error: { data: { code: 'MEMORY_ORGANIZER_UNAVAILABLE' } } });
        expect(resultOf(await pluginCall(host, 'memory.settings.get', {}, 'read'))).toMatchObject({
          proposalFormation: false,
        });
      },
      {
        pluginCatalog: plugins.host.catalog.filter(
          (entry) => entry.manifest.id === '@topos/plugin-memory',
        ),
        pluginContributions: plugins.host.registry,
      },
    );
  });
});

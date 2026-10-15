import { openSessionLog, type SessionEvent } from '@topos/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { dispatchControl } from '@/control.js';
import type { ToposHost } from '@/host.js';

import { openWorkspace, SAMPLE_PROFILE, withHost as platformWithHost } from '@host-test/support.js';

import {
  startOfficialPluginRuntimeFixture,
  type OfficialPluginRuntimeFixture,
} from '../fixtures/official-plugin-runtime.js';

const METHOD = 'context.usage';
let plugins: OfficialPluginRuntimeFixture;

beforeAll(async () => {
  plugins = await startOfficialPluginRuntimeFixture(
    new Set(['@topos/plugin-context', '@topos/plugin-work']),
  );
});

afterAll(async () => {
  await plugins?.dispose();
});

function withHost(
  run: (host: ToposHost) => Promise<void>,
  catalog = plugins.host.catalog,
  contributions = plugins.host.registry,
): Promise<void> {
  return platformWithHost(run, {
    pluginCatalog: catalog,
    pluginContributions: contributions,
  });
}

async function ownerIdOf(host: ToposHost): Promise<string> {
  const response = await dispatchControl(host, {
    jsonrpc: '2.0',
    id: 'list',
    method: 'plugin.list',
  });
  if (!('result' in response) || !Array.isArray(response.result)) {
    throw new Error(`插件目录不可读：${JSON.stringify(response)}`);
  }
  const owner = response.result.find(
    (entry): entry is { readonly id: string; readonly controls: readonly string[] } =>
      typeof entry === 'object' &&
      entry !== null &&
      'id' in entry &&
      typeof entry.id === 'string' &&
      'controls' in entry &&
      Array.isArray(entry.controls) &&
      entry.controls.includes(METHOD),
  );
  if (owner === undefined) {
    throw new Error('Context 用量 control 未进入真实插件目录。');
  }
  return owner.id;
}

async function callUsage(
  host: ToposHost,
  params: Readonly<{ workspaceId: string; sessionId: string }>,
) {
  return dispatchControl(host, {
    jsonrpc: '2.0',
    id: METHOD,
    method: 'plugin.call',
    params: { pluginId: await ownerIdOf(host), method: METHOD, params },
  });
}

describe('Context 用量控制面只归插件 owner', () => {
  it('刚创建但尚未落盘的空会话仍可由 owner 读取', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      await host.createSession('empty-live', 'w1');

      const response = await callUsage(host, { workspaceId: 'w1', sessionId: 'empty-live' });

      expect(response).toMatchObject({
        result: {
          estimatedTokens: 0,
          limitTokens: 1_000_000,
          limitSource: 'assumed',
        },
      });
    });
  });

  it('从真实 plugin.list 找到 owner，再经 plugin.call 返回当前模型可见用量', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      await host.createSession('s1', 'w1');
      await host.upsertModel({ ...SAMPLE_PROFILE, contextWindow: 200_000 }, 'secret-key');
      await host.selectModel('p1');
      const workspace = await host.workspaceOf('w1');
      const events = [
        { type: 'system.prompt', text: '系统规则'.repeat(100) },
        { type: 'run.model', runId: 'r1', model: 'demo', profileId: 'p1' },
        {
          type: 'run.tools',
          runId: 'r1',
          tools: [
            {
              name: 'Read',
              description: '读取文件',
              inputSchema: { type: 'object', properties: {} },
            },
          ],
        },
        { type: 'user.message', text: '请分析这份资料'.repeat(30) },
        { type: 'assistant.message', text: '正在分析' },
        { type: 'tool.result', callId: 'c1', name: 'Read', output: '资料内容'.repeat(40) },
      ] as const satisfies readonly SessionEvent[];
      await openSessionLog({ store: workspace.events, sessionId: 's1' }).append(events);

      const response = await callUsage(host, { workspaceId: 'w1', sessionId: 's1' });
      if (!('result' in response)) {
        throw new Error(`Context 用量调用失败：${JSON.stringify(response)}`);
      }
      const usage = response.result as {
        readonly estimatedTokens: number;
        readonly limitTokens: number;
        readonly limitSource: string;
        readonly parts: readonly { readonly kind: string; readonly estimatedTokens: number }[];
      };
      const tokensByPart = Object.fromEntries(
        usage.parts.map((part) => [part.kind, part.estimatedTokens]),
      );

      expect(usage.limitTokens).toBe(200_000);
      expect(usage.limitSource).toBe('configured');
      expect(usage.estimatedTokens).toBeGreaterThan(0);
      expect(tokensByPart.system).toBeGreaterThan(0);
      expect(tokensByPart.conversation).toBeGreaterThan(0);
      expect(tokensByPart.tools).toBeGreaterThan(0);
      expect(tokensByPart.injected).toBe(0);
      expect(usage.estimatedTokens).toBe(
        usage.parts.reduce((total, part) => total + part.estimatedTokens, 0),
      );
    });
  });

  it('拒绝用另一个工作区读取不属于它的会话', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      await host.createWorkspace('w2', 'w2');
      await host.createSession('owned-by-w1', 'w1');

      const response = await callUsage(host, { workspaceId: 'w2', sessionId: 'owned-by-w1' });

      expect(response).toMatchObject({
        error: { code: -32602, data: { code: 'CONTEXT_SESSION_NOT_FOUND' } },
      });
    });
  });

  it('输入框浮层界面经真实目录与界面会话读用量：平台只认 popover 布局，不认插件', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      await host.createSession('s-surface', 'w1');
      const listed = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 'list',
        method: 'plugin.list',
      });
      const rows = ('result' in listed ? listed.result : []) as readonly {
        readonly id: string;
        readonly surfaces?: readonly { readonly id: string; slot: string; layout: string }[];
      }[];
      const owner = rows.find((row) =>
        row.surfaces?.some((one) => one.slot === 'composer-addon' && one.layout === 'popover'),
      );
      const surface = owner?.surfaces?.find((one) => one.layout === 'popover');
      expect(owner?.id).toBe(await ownerIdOf(host));

      const opened = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 'open',
        method: 'plugin.surface.open',
        params: { pluginId: owner?.id, surfaceId: surface?.id },
      });
      const session = ('result' in opened ? opened.result : {}) as {
        readonly sessionToken?: string;
      };
      expect(typeof session.sessionToken).toBe('string');

      const response = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 'surface-call',
        method: 'plugin.call',
        params: {
          pluginId: owner?.id,
          method: METHOD,
          params: { workspaceId: 'w1', sessionId: 's-surface' },
          surfaceSession: session.sessionToken,
        },
      });
      expect(response).toMatchObject({ result: { estimatedTokens: 0, limitSource: 'assumed' } });
    });
  });

  it('owner 停用或撤销后通用路由 fail-closed', async () => {
    const disabledCatalog = plugins.host.catalog.map((entry) =>
      entry.manifest.declares.controls.includes(METHOD)
        ? { ...entry, state: 'disabled' as const }
        : entry,
    );
    await withHost(async (host) => {
      expect(await callUsage(host, { workspaceId: 'w1', sessionId: 's1' })).toMatchObject({
        error: { data: { code: 'PLUGIN_DISABLED' } },
      });
    }, disabledCatalog);

    const catalog = plugins.host.catalog.map((entry) => ({ ...entry }));
    await plugins.host.revoke();
    await withHost(
      async (host) => {
        expect(await callUsage(host, { workspaceId: 'w1', sessionId: 's1' })).toMatchObject({
          error: { data: { code: 'PLUGIN_CONTROL_UNAVAILABLE' } },
        });
      },
      catalog,
      plugins.host.registry,
    );
  });

  it('旧 session.context-usage RPC 已退役并返回 UNKNOWN_METHOD', async () => {
    await withHost(async (host) => {
      expect(
        await dispatchControl(host, {
          jsonrpc: '2.0',
          id: 'legacy',
          method: 'session.context-usage',
          params: { workspaceId: 'w1', sessionId: 's1' },
        }),
      ).toMatchObject({ error: { code: -32601, data: { code: 'UNKNOWN_METHOD' } } });
    });
  });
});

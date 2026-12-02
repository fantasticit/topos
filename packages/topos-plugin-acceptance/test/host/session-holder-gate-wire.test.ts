/**
 * 归属插件缺席的判据穿过真实 Host 与 App 的目录解析（S-APP-13a/b/c，design §23.15 ①）：宿主
 * `session.holder` 只回插件标识、拒收只回错误码与标识；App 用它对上 `plugin.list` 的目录状态得出
 * 输入区处境，打开会话即判，不等提交。
 */
import { describe, expect, it, vi } from 'vitest';

import { openSessionLog, sessionHolderEvent } from '@topos/core';

import { parseToposPluginManifest } from '@topos/plugin-contract';
import {
  sessionInputContribution,
  type PluginRegistrar,
  type PluginScopeContext,
  type PluginSessionControl,
} from '@topos/plugin-node-api';
import { holderGateOf } from '@topos/app/holder-gate';
import { queueEnvelopeOf as appQueueEnvelopeOf } from '@topos/app/queued-item';
import { pluginCatalogRowsOf } from '@topos/app/plugin-catalog';

import { dispatchControl } from '@/control.js';
import type { ToposHost } from '@/host.js';
import type { AgentEnvelope } from '@/types.js';
import { startRuntimePlugins } from '@host-test/runtime-plugins.js';
import { openWorkspace, provisionModel, withHost } from '@host-test/support.js';

const HOLDER = '@fixture/holder';

function manifest() {
  return parseToposPluginManifest(
    JSON.stringify({
      name: HOLDER,
      version: '0.0.1',
      toposPlugin: {
        protocol: '1.0',
        runtime: { entry: 'dist/plugin.js' },
        capability: {
          key: 'holder',
          title: '合成运行时',
          description: '归属判据夹具',
          defaultEnabled: true,
          dependencies: [],
          requires: [],
          modelSlots: [],
        },
        declares: {
          tools: [],
          prompts: [],
          controls: [],
          surfaces: [],
          appActions: [],
          events: [],
          interceptors: [],
          backgroundServices: [],
          providedSlots: [],
          consumedSlots: [],
          lifecycles: [{ id: 'main' }],
          sessionInputs: [{ id: 'main' }],
        },
      },
    }),
  );
}

async function rpc(host: ToposHost, method: string, params?: Record<string, unknown>) {
  const reply = await dispatchControl(host, { jsonrpc: '2.0', id: 1, method, params });
  return reply;
}

/** `plugin.list` 每一行的启用栏 → App 归属闸要的开关表（与 App 的 `capabilityRowsOf` 同一投影）。 */
function switchesOf(rows: unknown): { packageName: string; enabled: boolean }[] {
  return (rows as { id: string; enablement: { enabled: boolean } }[]).map((row) => ({
    packageName: row.id,
    enabled: row.enablement.enabled,
  }));
}

async function gateOf(host: ToposHost, sessionId: string) {
  const holder = await rpc(host, 'session.holder', { sessionId });
  const catalog = await rpc(host, 'plugin.list');
  if (!('result' in holder) || !('result' in catalog)) {
    throw new Error('RPC 失败');
  }
  return holderGateOf(
    (holder.result as { pluginId: string | null }).pluginId,
    pluginCatalogRowsOf(catalog.result),
    switchesOf(catalog.result),
  );
}

describe('归属插件处境穿真 Host 进 App', () => {
  it('写下归属后在场即放行；插件停用即按显示名收起输入区，拒收只回码与标识', async () => {
    const fixture = await startRuntimePlugins([
      {
        manifest: manifest(),
        activate(registrar: PluginRegistrar) {
          registrar.register(
            'session-input',
            'main',
            sessionInputContribution({
              claim: async () => ({ kind: 'claimed' as const, start: () => {}, holdSession: true }),
            }),
          );
        },
      },
    ]);
    try {
      await withHost(
        async (host) => {
          await openWorkspace(host);
          await provisionModel(host);
          await host.createSession('held', 'w1');
          expect((await gateOf(host, 'held')).kind).toBe('open');
          await host.submit('held', '第一句', 'read-only');
          host.emitStatus('held', 'idle');
          expect((await gateOf(host, 'held')).kind).toBe('open');

          const disabled = await rpc(host, 'plugin.set-enabled', {
            pluginId: HOLDER,
            enabled: false,
          });
          expect('result' in disabled).toBe(true);
          const gate = await gateOf(host, 'held');
          expect(gate.kind).toBe('blocked');
          expect(gate.kind === 'blocked' ? gate.title : undefined).toBe('合成运行时');
          expect(JSON.stringify(gate)).not.toContain(HOLDER);

          const refused = await rpc(host, 'session.submit', {
            sessionId: 'held',
            text: '第二句',
            sandboxMode: 'read-only',
          });
          expect(refused).toMatchObject({
            error: {
              message: 'SESSION_HOLDER_UNAVAILABLE',
              data: { code: 'SESSION_HOLDER_UNAVAILABLE', pluginId: HOLDER },
            },
          });
        },
        { pluginCatalog: fixture.runtime.catalog, pluginContributions: fixture.runtime.registry },
      );
    } finally {
      await fixture.dispose();
    }
  });
});

describe('宿主重启后的恢复空窗（S-APP-14）', () => {
  it('归属插件本代在场、尚未发布队列快照即为「正在恢复」；首个快照到达后原位替换', async () => {
    let control: PluginSessionControl | undefined;
    const fixture = await startRuntimePlugins([
      {
        manifest: manifest(),
        activate(registrar: PluginRegistrar) {
          registrar.register('lifecycle', 'main', {
            openUser(context: PluginScopeContext<'user'>) {
              control = context.sessionControl;
              return { close() {} };
            },
          });
          registrar.register(
            'session-input',
            'main',
            sessionInputContribution({ claim: async () => ({ kind: 'unclaimed' as const }) }),
          );
        },
      },
    ]);
    try {
      await withHost(
        async (host) => {
          await openWorkspace(host);
          await host.createSession('held', 'w1');
          // 上一代进程写下的归属事实：本进程内存里没有任何认领记录（等同重启）。
          const log = openSessionLog({
            store: (await host.workspaceOf('w1')).events,
            sessionId: 'held',
          });
          await log.append([sessionHolderEvent(HOLDER, Date.now())]);
          await rpc(host, 'plugin.list');
          const queues: ReturnType<typeof appQueueEnvelopeOf>[] = [];
          const listener = (envelope: AgentEnvelope) => {
            if (envelope.type === 'queue') {
              queues.push(appQueueEnvelopeOf(envelope as unknown as Record<string, unknown>));
            }
          };
          const stop = host.onEnvelope(listener);
          try {
            await host.attach(listener, 'held');
            await vi.waitFor(() => expect(queues.at(-1)?.restoring).toBe(true));

            expect(control).toBeDefined();
            // 归属者答复「我不另管队列」（撤回快照）同样结束空窗：平台队列即权威，不能永远停在占位。
            control!.publishQueue({ sessionId: 'held', workspaceId: 'w1' }, undefined);
            expect(queues.at(-1)).toEqual({ type: 'queue', sessionId: 'held', items: [] });

            control!.adopt({ sessionId: 'held', workspaceId: 'w1' });
            control!.publishQueue({ sessionId: 'held', workspaceId: 'w1' }, []);
            expect(queues.at(-1)).toEqual({ type: 'queue', sessionId: 'held', items: [] });
          } finally {
            stop();
          }
        },
        { pluginCatalog: fixture.runtime.catalog, pluginContributions: fixture.runtime.registry },
      );
    } finally {
      await fixture.dispose();
    }
  });
});

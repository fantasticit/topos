/**
 * 归属插件缺席的判据穿过真实 Host 与 App 的目录解析（S-APP-13a/b/c，design §23.15 ①）：宿主
 * `session.holder` 只回插件标识、拒收只回错误码与标识；App 用它对上 `plugin.list` 的目录状态得出
 * 输入区处境，打开会话即判，不等提交。
 */
import { describe, expect, it } from 'vitest';

import { parseToposPluginManifest } from '@topos/plugin-contract';
import { sessionInputContribution, type PluginRegistrar } from '@topos/plugin-node-api';
import { holderGateOf } from '@topos/app/holder-gate';
import { pluginCatalogRowsOf } from '@topos/app/plugin-catalog';

import { dispatchControl } from '@/control.js';
import type { ToposHost } from '@/host.js';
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

async function gateOf(host: ToposHost, sessionId: string) {
  const holder = await rpc(host, 'session.holder', { sessionId });
  const catalog = await rpc(host, 'plugin.list');
  const switches = await rpc(host, 'capability.list');
  if (!('result' in holder) || !('result' in catalog) || !('result' in switches)) {
    throw new Error('RPC 失败');
  }
  return holderGateOf(
    (holder.result as { pluginId: string | null }).pluginId,
    pluginCatalogRowsOf(catalog.result),
    switches.result as { packageName: string; enabled: boolean }[],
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
              claim: () => ({ kind: 'claimed', start: () => {}, holdSession: true }),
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

          const disabled = await rpc(host, 'capability.set', { id: 'holder', enabled: false });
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

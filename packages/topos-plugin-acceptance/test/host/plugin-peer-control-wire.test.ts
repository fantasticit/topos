import { describe, expect, it } from 'vitest';

import { dispatchControl } from '@/control.js';
import type { ToposHost } from '@/host.js';
import { startRuntimePlugins } from '@host-test/runtime-plugins.js';
import { withHost } from '@host-test/support.js';
import { syntheticPluginManifest } from '@host-test/synthetic-plugin.js';
import { controlContribution, type PluginControlContribution } from '@topos/plugin-node-api';

const PROVIDER = '@fixture/peer-provider';
const CONSUMER = '@fixture/peer-consumer';
const STRANGER = '@fixture/peer-stranger';

function relay(method: string): PluginControlContribution {
  return controlContribution([method], async (context, _method, params) => {
    if (context.peers === undefined) {
      throw new Error('宿主没有签发插件间调用端口');
    }
    try {
      return {
        ok: await context.peers.call(
          String(params.target),
          String(params.method),
          {},
          {
            signal: context.signal,
          },
        ),
      };
    } catch (error) {
      return { code: (error as { readonly code?: string }).code };
    }
  });
}

function relayCall(host: ToposHost, owner: string, method: string, targetMethod: string) {
  return dispatchControl(host, {
    jsonrpc: '2.0',
    id: `${owner}:${targetMethod}`,
    method: 'plugin.call',
    params: { pluginId: owner, method, params: { target: PROVIDER, method: targetMethod } },
  });
}

describe('插件间 control 调用 Wire', () => {
  it('只放行清单声明了依赖的调用方；目标停用时在途调用结果未知、之后不可调用', async () => {
    let releaseHold: ((value: unknown) => void) | undefined;
    let enterHold!: (signal: AbortSignal) => void;
    const holdEntered = new Promise<AbortSignal>((resolve) => {
      enterHold = resolve;
    });
    const fixture = await startRuntimePlugins([
      {
        manifest: syntheticPluginManifest({
          id: PROVIDER,
          key: 'peer-provider',
          controls: ['provider.echo', 'provider.hold'],
        }),
        activate(registrar) {
          registrar.register(
            'control',
            'provider.echo',
            controlContribution(['provider.echo'], async () => ({
              generation: registrar.plugin.generation,
            })),
          );
          registrar.register(
            'control',
            'provider.hold',
            controlContribution(['provider.hold'], (context) => {
              const held = new Promise((resolve) => {
                releaseHold = resolve;
              });
              enterHold(context.signal ?? new AbortController().signal);
              return held;
            }),
          );
        },
      },
      {
        manifest: syntheticPluginManifest({
          id: CONSUMER,
          key: 'peer-consumer',
          controls: ['consumer.relay'],
          dependencies: [{ id: PROVIDER, range: '0.0.1', required: false }],
        }),
        activate(registrar) {
          registrar.register('control', 'consumer.relay', relay('consumer.relay'));
        },
      },
      {
        manifest: syntheticPluginManifest({
          id: STRANGER,
          key: 'peer-stranger',
          controls: ['stranger.relay'],
        }),
        activate(registrar) {
          registrar.register('control', 'stranger.relay', relay('stranger.relay'));
        },
      },
    ]);
    try {
      await withHost(
        async (host) => {
          expect(await relayCall(host, CONSUMER, 'consumer.relay', 'provider.echo')).toMatchObject({
            result: { ok: { generation: 1 } },
          });
          expect(await relayCall(host, STRANGER, 'stranger.relay', 'provider.echo')).toMatchObject({
            result: { code: 'PLUGIN_PEER_UNDECLARED' },
          });

          const holding = relayCall(host, CONSUMER, 'consumer.relay', 'provider.hold');
          const holdSignal = await holdEntered;
          const aborted = new Promise<void>((resolve) => {
            holdSignal.addEventListener('abort', () => resolve(), { once: true });
          });
          const disabling = dispatchControl(host, {
            jsonrpc: '2.0',
            id: 'disable-provider',
            method: 'plugin.set-enabled',
            params: { pluginId: PROVIDER, enabled: false },
          });
          // 中止由停用流程异步触发：以 abort 事件为准等待，而不是轮询固定次数。
          await aborted;
          releaseHold?.('late');
          expect(await disabling).toHaveProperty('result');
          expect(await holding).toMatchObject({
            result: { code: 'PLUGIN_CONTROL_OUTCOME_UNKNOWN' },
          });
          expect(await relayCall(host, CONSUMER, 'consumer.relay', 'provider.echo')).toMatchObject({
            result: { code: 'PLUGIN_PEER_UNAVAILABLE' },
          });
        },
        {
          pluginCatalog: fixture.runtime.catalog,
          pluginContributions: fixture.runtime.registry,
          pluginActivationControl: fixture.runtime,
        },
      );
    } finally {
      await fixture.dispose();
    }
  });

  it('仅限插件间调用的方法：插件间调用照常，界面与宿主外部经 plugin.call 一律拒绝', async () => {
    const fixture = await startRuntimePlugins([
      {
        manifest: syntheticPluginManifest({
          id: PROVIDER,
          key: 'peer-provider',
          controls: ['provider.echo'],
          peerOnlyControls: ['provider.echo'],
        }),
        activate(registrar) {
          registrar.register(
            'control',
            'provider.echo',
            controlContribution(['provider.echo'], async () => ({ echoed: true })),
          );
        },
      },
      {
        manifest: syntheticPluginManifest({
          id: CONSUMER,
          key: 'peer-consumer',
          controls: ['consumer.relay'],
          dependencies: [{ id: PROVIDER, range: '0.0.1', required: false }],
        }),
        activate(registrar) {
          registrar.register('control', 'consumer.relay', relay('consumer.relay'));
        },
      },
    ]);
    try {
      await withHost(
        async (host) => {
          expect(await relayCall(host, CONSUMER, 'consumer.relay', 'provider.echo')).toMatchObject({
            result: { ok: { echoed: true } },
          });
          expect(
            await dispatchControl(host, {
              jsonrpc: '2.0',
              id: 'direct',
              method: 'plugin.call',
              params: { pluginId: PROVIDER, method: 'provider.echo', params: {} },
            }),
          ).toMatchObject({ error: { data: { code: 'PLUGIN_CONTROL_PEER_ONLY' } } });
        },
        {
          pluginCatalog: fixture.runtime.catalog,
          pluginContributions: fixture.runtime.registry,
          pluginActivationControl: fixture.runtime,
        },
      );
    } finally {
      await fixture.dispose();
    }
  });
});

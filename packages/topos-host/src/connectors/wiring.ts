import { startAutomationDeliveries } from './automation.js';
import { createFeishuAdapter, FEISHU_CHANNEL_DEFINITION } from './feishu-adapter.js';
import { assistantRoutingStore, assistantStore } from '../assistants/store.js';
import {
  ConnectorEngine,
  ConnectorManager,
  createProviderAdapter,
  createConnectorStore,
  type Binding,
  type ConnectorAdapter,
  type ConnectorProvider,
} from '@topos/plugin-connectors';
import { weixinProvider } from '@topos/connector-weixin';
import { wecomProvider } from '@topos/connector-wecom';
import type { ToposHost } from '../host.js';
import {
  kernelPluginConnectorProvidersOf,
  watchKernelPluginConnectorProviders,
} from '../kernel-plugins.js';
import { createConnectorDispatch, type ConnectorNotice } from './dispatch.js';
import type { ConnectorProviderContribution } from './plugin-providers.js';

interface WiringState {
  readonly manager: ConnectorManager;
  readonly adapters: Map<
    string,
    { readonly provider: ConnectorProvider; readonly adapter: ConnectorAdapter }
  >;
  service?: ConnectorServiceState | undefined;
}

interface ConnectorServiceState {
  active: boolean;
  stopped: boolean;
  tail: Promise<unknown>;
  stopDeliveries?: (() => Promise<void>) | undefined;
  readonly unwatch: () => void;
}

const wiring = new WeakMap<ToposHost, WiringState>();
const feishuProviders = new WeakMap<ToposHost, ConnectorProvider>();
function builtinProvidersFor(host: ToposHost): readonly ConnectorProvider[] {
  let provider = feishuProviders.get(host);
  if (provider === undefined) {
    provider = {
      version: '1.0.0',
      definition: FEISHU_CHANNEL_DEFINITION,
      createAdapter: () => createFeishuAdapter(host.process.docs, host.userId),
    };
    feishuProviders.set(host, provider);
  }
  return [weixinProvider, wecomProvider, provider];
}

/** 仅桌面组合根具体化提供方；监听生命周期由 daemon 单例锁管理。 */
export function connectorManagerFor(host: ToposHost): ConnectorManager {
  let state = wiring.get(host);
  if (state === undefined) {
    const adapters = new Map<string, { provider: ConnectorProvider; adapter: ConnectorAdapter }>();
    for (const provider of builtinProvidersFor(host)) {
      adapters.set(`builtin:${provider.definition.id}`, {
        provider,
        adapter: createProviderAdapter(provider, { media: host.process.blobs }),
      });
    }
    state = {
      adapters,
      manager: new ConnectorManager(
        new ConnectorEngine(
          assistantRoutingStore(
            createConnectorStore(host.process.docs, host.userId),
            assistantStore(host.process.docs, host.userId),
          ),
          [...adapters.values()].map((one) => one.adapter),
          createConnectorDispatch(host, noticeFor(host)),
        ),
      ),
    };
    wiring.set(host, state);
  }
  return state.manager;
}

function noticeFor(host: ToposHost): ConnectorNotice {
  return Object.assign(
    async (binding: Binding, text: string, deliveryId: string) => {
      if (!connectorServicesEnabled(host)) {
        return;
      }
      const active = connectorManagerFor(host);
      await active.engine.queueDelivery(binding.id, text, deliveryId);
      await active.engine.flush();
    },
    {
      cancel: async (binding: Binding, deliveryIdPrefix: string) => {
        await connectorManagerFor(host).engine.cancelDeliveries(binding.id, deliveryIdPrefix);
      },
    },
  );
}

export async function startConnectorServices(
  host: ToposHost,
  enabled = true,
): Promise<() => Promise<void>> {
  void connectorManagerFor(host);
  const state = wiring.get(host) as WiringState;
  const sync = (providers: readonly ConnectorProviderContribution[]): Promise<void> =>
    syncPluginProviders(host, providers);
  const unwatch = watchKernelPluginConnectorProviders(host, sync);
  const service: ConnectorServiceState = {
    active: false,
    stopped: false,
    tail: Promise.resolve(),
    unwatch,
  };
  state.service = service;
  try {
    await sync(await kernelPluginConnectorProvidersOf(host));
    await setConnectorServicesEnabled(host, enabled);
  } catch (error) {
    service.unwatch();
    await transitionService(host, service, false).catch(() => undefined);
    service.stopped = true;
    delete state.service;
    throw error;
  }
  return async () => {
    service.unwatch();
    await setConnectorServicesEnabled(host, false);
    service.stopped = true;
    if (state.service === service) {
      delete state.service;
    }
  };
}

/** 能力开关的即时落点：关闭即停监听与发送，重新打开不要求重启 daemon。 */
export function setConnectorServicesEnabled(host: ToposHost, enabled: boolean): Promise<void> {
  const service = wiring.get(host)?.service;
  if (service === undefined || service.stopped) {
    return Promise.resolve();
  }
  const running = service.tail.then(
    () => transitionService(host, service, enabled),
    () => transitionService(host, service, enabled),
  );
  service.tail = running.catch(() => undefined);
  return running;
}

export function connectorServicesEnabled(host: ToposHost): boolean {
  return wiring.get(host)?.service?.active === true;
}

async function transitionService(
  host: ToposHost,
  service: ConnectorServiceState,
  enabled: boolean,
): Promise<void> {
  if (enabled === service.active) {
    return;
  }
  const manager = connectorManagerFor(host);
  if (enabled) {
    await manager.engine.start();
    service.stopDeliveries = startAutomationDeliveries(host);
    service.active = true;
    return;
  }
  const stopDeliveries = service.stopDeliveries;
  delete service.stopDeliveries;
  await stopDeliveries?.();
  await manager.stop();
  service.active = false;
}

async function syncPluginProviders(
  host: ToposHost,
  contributions: readonly ConnectorProviderContribution[],
): Promise<void> {
  const state = wiring.get(host);
  if (state === undefined) {
    return;
  }
  const selected = new Map<
    string,
    { readonly key: string; readonly provider: ConnectorProvider }
  >();
  for (const provider of builtinProvidersFor(host)) {
    selected.set(provider.definition.id, { key: `builtin:${provider.definition.id}`, provider });
  }
  for (const contribution of contributions) {
    const id = contribution.provider.definition.id;
    if (selected.has(id)) {
      const say =
        host.onPluginNotice ?? ((line: string): void => void process.stderr.write(`${line}\n`));
      say(
        `[topos-host] CONNECTOR_PROVIDER_CONFLICT ${contribution.pluginId}：` +
          `连接器提供方 ${id} 与已启用的提供方重名，本次未启用。`,
      );
      continue;
    }
    selected.set(id, { key: `${contribution.pluginId}:${id}`, provider: contribution.provider });
  }
  const next: ConnectorAdapter[] = [];
  const retained = new Set<string>();
  for (const { key, provider } of selected.values()) {
    const current = state.adapters.get(key);
    const adapter =
      current !== undefined && current.provider === provider
        ? current.adapter
        : createProviderAdapter(provider, { media: host.process.blobs });
    state.adapters.set(key, { provider, adapter });
    retained.add(key);
    next.push(adapter);
  }
  await state.manager.engine.replaceAdapters(next);
  for (const key of state.adapters.keys()) {
    if (!retained.has(key)) {
      state.adapters.delete(key);
    }
  }
}

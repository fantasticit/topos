import { stat } from 'node:fs/promises';

import {
  backgroundServiceContribution,
  controlContribution,
  resolveWithinWorkspace,
  runContribution,
  toolExtensionContribution,
  userDataDocKey,
  type PluginBackgroundServiceContext,
  type PluginControlContribution,
  type PluginRunContribution,
  type PluginAgentAccess,
  type PluginExtensionSlotAccess,
  type PluginModelProfileAccess,
  type PluginWorkspaceAccess,
  type ToolExtensionContribution,
} from '@topos/plugin-node-api';

import { pendingDeliveryPrefix } from './delivery-control.js';
import { assistantRoutingStore, assistantStore } from './assistant-store.js';
import { CONNECTOR_CONTROL_METHODS, handleConnectorControl } from './connector-control.js';
import { ConnectorEngine } from './engine.js';
import { ConnectorManager } from './manager.js';
import { outboundAttachments } from './outbound-files.js';
import { createOutboundToolsFromListing, type OutboundToolListing } from './outbound-tool.js';
import { createProviderAdapter } from './provider.js';
import { createRemoteTaskDispatch } from './remote-dispatch.js';
import { createRemoteMessageMaterializer } from './remote-message.js';
import { ASSISTANT_CONNECTOR_SLOT } from './session-projection.js';
import { createConnectorStore } from './store.js';
import type { RemoteInteractionNotice } from './remote-interaction.js';
import type { Binding, ConnectorMediaKind } from './types.js';

export const ASSISTANT_CHANNEL_BACKGROUND_SERVICE = 'assistant-channels.runtime';
export const ASSISTANT_CHANNEL_RUN = 'assistant-channels.outbound';
export const ASSISTANT_CHANNEL_RUN_CONFIG = 'topos.assistant-channels.outbound';
export const ASSISTANT_CHANNEL_TOOL = 'connector_send';

interface ActiveRuntime {
  readonly context: RequiredRuntimeContext;
  readonly manager: ConnectorManager;
  readonly refreshAdapters: () => Promise<void>;
  readonly stopRefreshing: () => void;
  ready: Promise<void>;
  stopPendingDeliveries?: (() => Promise<void>) | undefined;
}

type RequiredRuntimeContext = Omit<
  PluginBackgroundServiceContext,
  'agent' | 'extensionSlots' | 'models' | 'runtime' | 'userId' | 'workspace'
> & {
  readonly agent: PluginAgentAccess;
  readonly extensionSlots: PluginExtensionSlotAccess;
  readonly models: PluginModelProfileAccess;
  readonly runtime: NonNullable<PluginBackgroundServiceContext['runtime']>;
  readonly userId: string;
  readonly workspace: PluginWorkspaceAccess & Required<Pick<PluginWorkspaceAccess, 'saveFile'>>;
};

interface OutboundRunConfig {
  readonly listing: OutboundToolListing;
}

export interface AssistantChannelRuntimeContributions {
  readonly background: ReturnType<typeof backgroundServiceContribution>;
  readonly control: PluginControlContribution;
  readonly run: PluginRunContribution;
  readonly tool: ToolExtensionContribution;
}

export function createAssistantChannelRuntimeContributions(): AssistantChannelRuntimeContributions {
  let active: ActiveRuntime | undefined;
  const requireActive = async (): Promise<ActiveRuntime> => {
    if (active === undefined) {
      throw new Error('消息通道服务尚未启动，请稍后重试。');
    }
    await active.ready;
    return active;
  };
  const background = backgroundServiceContribution((context) => {
    if (active !== undefined) {
      throw new Error('消息通道服务已经启动。');
    }
    const required = requiredContext(context);
    const { manager, refreshAdapters, stopRefreshing } = createManager(required);
    const instance: ActiveRuntime = {
      context: required,
      manager,
      refreshAdapters,
      stopRefreshing,
      ready: Promise.resolve(),
    };
    instance.ready = manager.engine.start().then(() => {
      instance.stopPendingDeliveries = startPendingDeliveries(instance);
    });
    void instance.ready.catch(() => undefined);
    active = instance;
    return {
      async close() {
        if (active !== instance) {
          return;
        }
        instance.stopRefreshing();
        active = undefined;
        await instance.ready.catch(() => undefined);
        await instance.stopPendingDeliveries?.();
        await manager.stop();
      },
    };
  });
  const control = controlContribution(CONNECTOR_CONTROL_METHODS, async (_context, method, params) =>
    connectorControl(await requireActive(), method, params),
  );
  const run = runContribution({
    async materialize(context) {
      const runtime = await requireActive();
      await runtime.refreshAdapters();
      const listing = await runtime.manager.list();
      return listing.bindings.some(
        (binding) => binding.workspaceId === context.workspace.workspaceId,
      )
        ? { extensions: { [ASSISTANT_CHANNEL_RUN_CONFIG]: { listing } } }
        : {};
    },
  });
  const tool = toolExtensionContribution((context) => {
    const config = context.config.extensions?.[ASSISTANT_CHANNEL_RUN_CONFIG] as
      OutboundRunConfig | undefined;
    const ask = context.config.ask;
    if (config === undefined || ask === undefined || active === undefined) {
      return [];
    }
    const workspaceId = context.run.session.workspace.workspaceId;
    return createOutboundToolsFromListing({
      workspaceId,
      sessionId: context.run.session.sessionId,
      ask,
      signal: context.run.signal,
      listing: config.listing,
      port: outboundPort(active, workspaceId),
    });
  });
  return Object.freeze({ background, control, run, tool });
}

function requiredContext(context: PluginBackgroundServiceContext): RequiredRuntimeContext {
  if (
    context.runtime === undefined ||
    context.userId === undefined ||
    context.workspace === undefined ||
    context.workspace.saveFile === undefined ||
    context.models === undefined ||
    context.extensionSlots === undefined ||
    context.agent === undefined
  ) {
    throw new Error('当前宿主没有提供消息通道所需的平台能力。');
  }
  return context as RequiredRuntimeContext;
}

interface ProviderEntry {
  readonly id: string;
  readonly generation: number;
  readonly value: unknown;
}

function reportProviderError(id: string, error: unknown): void {
  process.stderr.write(`[topos-plugin-assistant-channels] 提供方 ${id} 已跳过：${String(error)}\n`);
}

function providerEntries(context: RequiredRuntimeContext): readonly ProviderEntry[] {
  return context.extensionSlots.consumers(ASSISTANT_CONNECTOR_SLOT).flatMap((lease) => {
    try {
      return [{ id: lease.owner.id, generation: lease.owner.generation, value: lease.value() }];
    } catch (error) {
      reportProviderError(lease.owner.id, error);
      return [];
    }
  });
}

interface ProviderPair {
  readonly entry: ProviderEntry;
  readonly adapter: import('./types.js').ConnectorAdapter;
}

function selectProviderPairs(
  entries: readonly ProviderEntry[],
  previous: readonly ProviderPair[],
  adapterContext: Parameters<typeof createProviderAdapter>[1],
): ProviderPair[] {
  const ids = new Set<string>();
  return entries.flatMap((entry) => {
    try {
      const old = previous.find((one) => sameProviderEntry(entry, one.entry));
      const adapter = old?.adapter ?? createProviderAdapter(entry.value as never, adapterContext);
      const id = adapter.definition.id;
      if (ids.has(id)) {
        throw new Error(`连接器提供方标识重复：${id}。`);
      }
      ids.add(id);
      return [{ entry, adapter }];
    } catch (error) {
      reportProviderError(entry.id, error);
      return [];
    }
  });
}

function createManager(context: RequiredRuntimeContext): {
  readonly manager: ConnectorManager;
  readonly refreshAdapters: () => Promise<void>;
  readonly stopRefreshing: () => void;
} {
  const store = assistantRoutingStore(
    createConnectorStore(context.runtime.docs, context.userId),
    assistantStore(context.runtime.docs, context.userId),
  );
  const entries = providerEntries(context);
  const adapterContext = {
    media: context.runtime.blobs,
    documents: context.runtime.docs,
    documentNamespace: userDataDocKey(context.userId, 'channels'),
  };
  let pairs = selectProviderPairs(entries, [], adapterContext);
  const managerRef: { current?: ConnectorManager } = {};
  const notify = remoteNotice(
    () => {
      if (managerRef.current === undefined) {
        throw new Error('消息通道运行时尚未就绪。');
      }
      return managerRef.current;
    },
    () => refreshAdapters(),
  );
  const manager = new ConnectorManager(
    new ConnectorEngine(
      store,
      pairs.map((one) => one.adapter),
      remoteDispatch(context, notify),
    ),
  );
  managerRef.current = manager;
  let pending = Promise.resolve();
  let stopped = false;
  const refreshAdapters = (): Promise<void> => {
    const next = pending.then(async () => {
      if (stopped) {
        return;
      }
      const current = providerEntries(context);
      if (stopped) {
        return;
      }
      const next = selectProviderPairs(current, pairs, adapterContext);
      if (
        next.length === pairs.length &&
        next.every((one, index) => one.adapter === pairs[index]?.adapter) &&
        !manager.engine.needsAdapterRetirement
      ) {
        return;
      }
      try {
        await manager.engine.replaceAdapters(next.map((one) => one.adapter));
      } finally {
        // 引擎先切换适配器，退役存储失败时仍须同步配对关系。
        if (manager.engine.adapters.every((adapter, index) => adapter === next[index]?.adapter)) {
          pairs = next;
        }
      }
    });
    pending = next.catch(() => undefined);
    return next;
  };
  return {
    manager,
    refreshAdapters,
    stopRefreshing: () => {
      stopped = true;
    },
  };
}

function sameProviderEntry(left: ProviderEntry, right: ProviderEntry | undefined): boolean {
  return (
    left.id === right?.id && left.generation === right.generation && left.value === right.value
  );
}

function remoteNotice(
  manager: () => ConnectorManager,
  refreshAdapters: () => Promise<void>,
): RemoteInteractionNotice {
  return Object.assign(
    async (binding: Binding, text: string, deliveryId: string) => {
      await refreshAdapters();
      await manager().engine.queueDelivery(binding.id, text, deliveryId);
      await manager().engine.flush();
    },
    {
      cancel: async (binding: Binding, deliveryIdPrefix: string) => {
        await manager().engine.cancelDeliveries(binding.id, deliveryIdPrefix);
      },
    },
  );
}

function remoteDispatch(
  context: RequiredRuntimeContext,
  notify: RemoteInteractionNotice,
): ReturnType<typeof createRemoteTaskDispatch> {
  const connectors = createConnectorStore(context.runtime.docs, context.userId);
  const assistants = assistantStore(context.runtime.docs, context.userId);
  const messages = createRemoteMessageMaterializer({
    readBlob: (locator) => context.runtime.blobs.get(locator),
    saveUpload: (workspaceId, name, contentBase64) =>
      context.workspace.saveFile(workspaceId, name, contentBase64),
  });
  return createRemoteTaskDispatch({
    routing: assistantRoutingStore(connectors, assistants),
    assistants,
    notify,
    messages,
    interruptedText: '上次运行被中断。为避免重复执行，未自动重新提交；请在应用中检查任务后重试。',
    port: {
      readOutcome: (binding, item) =>
        context.agent.readInputOutcome(binding.workspaceId, binding.sessionId, item.id),
      session: (sessionId) => context.agent.session(sessionId),
      createSession: (sessionId, workspaceId) =>
        context.agent.createSession(sessionId, workspaceId),
      submit: (connection, binding, item, text) =>
        context.agent.submit({
          sessionId: binding.sessionId,
          text,
          sandboxMode: connection.sandboxMode,
          ...(connection.modelProfileId === undefined
            ? {}
            : { modelProfileId: connection.modelProfileId }),
          inputId: item.id,
        }),
      listPending: (sessionId) => context.agent.listPending(sessionId),
      pending: (id) => context.agent.pending(id),
      answer: (sessionId, id, answer) => context.agent.answer(sessionId, id, answer),
      cancel: (sessionId) => context.agent.cancel(sessionId),
      subscribe: (listener) => context.agent.subscribe(listener),
    },
  });
}

async function connectorControl(
  runtime: ActiveRuntime,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  await runtime.refreshAdapters();
  const { context, manager } = runtime;
  return handleConnectorControl(
    {
      manager: {
        list: () => manager.list(),
        begin: (provider, credential, connectionId) =>
          manager.begin(provider, credential, connectionId),
        poll: (id, code) => manager.poll(id, code),
        cancel: (id) => manager.cancel(id),
        configure: (id, draft, revision) => manager.configure(id, draft, revision),
        update: (id, revision, patch) => manager.update(id, revision, patch),
        remove: (id, revision) => manager.remove(id, revision),
        retry: (id, confirmed) => manager.retry(id, confirmed),
        queueDelivery: (bindingId, text, deliveryId) =>
          manager.engine.queueDelivery(bindingId, text, deliveryId),
        flush: () => manager.engine.flush(),
      },
      assistants: assistantStore(context.runtime.docs, context.userId),
      servicesEnabled: true,
      listWorkspaces: () => context.workspace.list?.() ?? Promise.resolve([]),
      requireWorkspace: (workspaceId) => context.workspace.rootOf(workspaceId),
      requireModel: (modelProfileId) => context.models.require(modelProfileId),
    },
    method,
    params,
  );
}

function outboundPort(runtime: ActiveRuntime, workspaceId: string) {
  const { context, manager } = runtime;
  return {
    list: async () => {
      await runtime.refreshAdapters();
      return manager.list();
    },
    attachments: (
      _workspaceId: string,
      refs: readonly string[],
      supported: readonly ConnectorMediaKind[],
    ) =>
      outboundAttachments(
        {
          resolveFile: async (_id, ref) => {
            const workspace = await context.workspace.contextOf?.(workspaceId);
            if (workspace === undefined) {
              throw new Error('当前宿主不能读取工作区文件。');
            }
            return resolveWithinWorkspace(workspace.scope.root, ref, context.runtime.pathResolver);
          },
          statFile: async (file) => {
            const info = await stat(file);
            return { file: info.isFile(), bytes: info.size };
          },
          readFile: (file) => context.runtime.workspaceFs.readBytes(file),
          storeBlob: (content) => context.runtime.blobs.put(content),
        },
        workspaceId,
        refs,
        supported,
      ),
    queueDelivery: (
      bindingId: string,
      text: string,
      deliveryId?: string,
      attachments?: readonly import('./types.js').ConnectorAttachment[],
    ) =>
      runtime
        .refreshAdapters()
        .then(() => manager.engine.queueDelivery(bindingId, text, deliveryId, attachments)),
    flush: async () => {
      await runtime.refreshAdapters();
      await manager.engine.flush();
    },
  };
}

interface PendingDelivery {
  readonly sessionId: string;
  readonly workspaceId: string;
  readonly bindingId: string;
  readonly inputId: string;
  readonly status?: 'unavailable' | undefined;
  readonly output?: string | undefined;
  readonly reason?: string | undefined;
}

function pendingPrefix(runtime: ActiveRuntime): string {
  return pendingDeliveryPrefix(runtime.context.userId);
}

function startPendingDeliveries(runtime: ActiveRuntime): () => Promise<void> {
  let running: Promise<void> = Promise.resolve();
  let busy = false;
  const tick = (): void => {
    if (busy) {
      return;
    }
    busy = true;
    running = flushPendingDeliveries(runtime)
      .catch(() => undefined)
      .finally(() => {
        busy = false;
      });
  };
  const timer = setInterval(tick, 2_000);
  tick();
  return async () => {
    clearInterval(timer);
    await running;
  };
}

async function flushPendingDeliveries(runtime: ActiveRuntime): Promise<void> {
  await runtime.refreshAdapters().catch((error: unknown) => {
    process.stderr.write(`[topos-plugin-assistant-channels] 提供方刷新失败：${String(error)}\n`);
  });
  const { docs } = runtime.context.runtime;
  for (const key of await docs.list(pendingPrefix(runtime))) {
    await deliverPending(runtime, key).catch(() => undefined);
  }
  await runtime.manager.engine.flush();
}

async function deliverPending(runtime: ActiveRuntime, key: string): Promise<void> {
  const { docs } = runtime.context.runtime;
  const raw = await docs.read(key);
  if (raw === null) {
    return;
  }
  const result = JSON.parse(raw) as PendingDelivery;
  if (result.status === 'unavailable') {
    return;
  }
  const outcome = await runtime.context.agent.readInputOutcome(
    result.workspaceId,
    result.sessionId,
    result.inputId,
  );
  if (!outcome.settled) {
    return;
  }
  const listing = await runtime.manager.list();
  const binding = listing.bindings.find((item) => item.id === result.bindingId);
  const connection = listing.connections.find((item) => item.id === binding?.connectionId);
  if (connection !== undefined && !listing.catalog.some((one) => one.id === connection.provider)) {
    return;
  }
  try {
    await runtime.manager.engine.queueDelivery(
      result.bindingId,
      outcome.text || '定时任务已结束，请在应用中查看结果。',
      result.inputId,
    );
  } catch {
    await docs.write(
      key,
      JSON.stringify({
        ...result,
        status: 'unavailable',
        output: outcome.text,
        reason: '通知目标已删除或不可用；任务结果已保留，请重新选择消息通道会话。',
      } satisfies PendingDelivery),
    );
    return;
  }
  await docs.delete(key);
}

export { pendingDeliveryKey } from './delivery-control.js';

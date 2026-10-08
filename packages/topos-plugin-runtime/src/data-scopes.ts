import type {
  PluginDataScopeHandle,
  PluginDataScopeKind,
  PluginIdentity,
} from '@topos/plugin-node-api';

import type { PluginContributionRegistry } from './contribution-registry.js';
import { PluginActivationRollbackError } from './activation-failure.js';
import { createScopedDataHandle, platformAccess } from './data-scope-access.js';
import { drainPluginScopes } from './data-scope-drain.js';
import { userScope } from './data-scope-facades.js';
import { lifecycleContributionOf, scopeHookOf } from './data-scope-lifecycle.js';
import {
  closeScopeResources,
  manageScopeResource,
  type ManagedScopeResource,
  quiesceScopeResources,
  rollbackScopeResources,
} from './data-scope-resources.js';
import { createPluginExtensionSlotAccess } from './extension-slots.js';
import {
  scopePeersOf,
  scopePresentationOf,
  scopeSessionControlOf,
  type PluginDataScopeRuntimeOptions,
} from './data-scope-peers.js';
import { pluginsFor } from './data-scope-plugins.js';
import type { PluginPeerControlInvoker } from './plugin-peer-access.js';

export type PluginPlatformCapabilities = Readonly<Record<string, object>>;

export interface OpenScopeOptions {
  readonly id: string;
  readonly platform: PluginPlatformCapabilities;
  readonly enabledPluginIds?: ReadonlySet<string>;
  /** 本轮不可变贡献视图；只用于 run scope，live registry 仍负责 generation 失效。 */
  readonly contributions?: PluginContributionRegistry | undefined;
}

type ScopedHandle = ReturnType<typeof createScopedDataHandle>;
type ScopeLineage = ReadonlyMap<string, ReadonlyMap<string, PluginDataScopeHandle>>;

export interface PluginDataScopeRuntime {
  openUser(options: OpenScopeOptions): Promise<PluginUserScope>;
}

export interface PluginUserScope extends PluginOpenedDataScope {
  openWorkspace(options: OpenScopeOptions): Promise<PluginWorkspaceScope>;
}

export interface PluginWorkspaceScope extends PluginOpenedDataScope {
  openSession(options: OpenScopeOptions): Promise<PluginSessionScope>;
}

export interface PluginSessionScope extends PluginOpenedDataScope {
  openRun(options: OpenScopeOptions): Promise<PluginRunScope>;
}

export type PluginRunScope = PluginOpenedDataScope;

export interface PluginOpenedDataScope {
  readonly extensionSlots: ReturnType<typeof createPluginExtensionSlotAccess>;
  scopeOf(pluginId: string): PluginDataScopeHandle;
  readyScopeOf(pluginId: string): Promise<PluginDataScopeHandle>;
  quiesce(): Promise<void>;
  close(): Promise<void>;
}

function assertOpeningGenerationsActive(
  registry: PluginContributionRegistry,
  handles: ReadonlyMap<string, ScopedHandle>,
): void {
  for (const [pluginId, scoped] of handles) {
    const plugin = scoped.handle.assertActive().plugin;
    if (registry.generationState(plugin) !== 'active') {
      throw new Error(`插件 ${pluginId} 的 generation 在作用域打开期间不再 active。`);
    }
  }
}

function childLineages(
  parents: ScopeLineage,
  handles: ReadonlyMap<string, ScopedHandle>,
  kind: PluginDataScopeKind,
): Map<string, ReadonlyMap<string, PluginDataScopeHandle>> {
  return new Map(
    [...handles].map(([id, scoped]) => [
      id,
      new Map([...(parents.get(id) ?? []), [kind, scoped.handle]]),
    ]),
  );
}

function parentKind(kind: PluginDataScopeKind): PluginDataScopeKind | undefined {
  if (kind === 'workspace') {
    return 'user';
  }
  if (kind === 'session') {
    return 'workspace';
  }
  if (kind === 'run') {
    return 'session';
  }
  return undefined;
}

function openScope<K extends PluginDataScopeKind>(
  coordinator: ScopeCoordinator,
  kind: K,
  options: OpenScopeOptions,
  parents: ScopeLineage,
  releaseParent?: () => void,
): Promise<OpenedScope> {
  return coordinator.runExclusive(() =>
    openScopeOnce(coordinator, kind, options, parents, releaseParent),
  );
}

async function openScopeOnce<K extends PluginDataScopeKind>(
  coordinator: ScopeCoordinator,
  kind: K,
  options: OpenScopeOptions,
  parents: ScopeLineage,
  releaseParent?: () => void,
): Promise<OpenedScope> {
  const { registry } = coordinator;
  const contributions = options.contributions ?? registry;
  const handles = new Map<string, ScopedHandle>();
  const resources: ManagedScopeResource[] = [];
  try {
    const plugins = pluginsFor(contributions, options.enabledPluginIds);
    for (const plugin of plugins.values()) {
      const parent = parents.get(plugin.id)?.get(parentKind(kind) ?? '');
      if (kind !== 'user' && parent === undefined) {
        continue;
      }
      handles.set(plugin.id, createScopedDataHandle(plugin, kind, options.id, parent));
    }
    const lineages = childLineages(parents, handles, kind);
    const enabled = new Set(handles.keys());
    const pluginOrder = new Map([...plugins.keys()].map((id, index) => [id, index]));
    const lifecycles = [...contributions.list('lifecycle')].sort(
      (left, right) =>
        (pluginOrder.get(left.plugin.id) ?? Number.MAX_SAFE_INTEGER) -
        (pluginOrder.get(right.plugin.id) ?? Number.MAX_SAFE_INTEGER),
    );
    for (const record of lifecycles) {
      const scoped = handles.get(record.plugin.id);
      if (scoped === undefined) {
        continue;
      }
      const hook = scopeHookOf(lifecycleContributionOf(record.value, record.plugin.id), kind);
      if (hook === undefined) {
        continue;
      }
      const resource = await hook({
        kind,
        scope: scoped.handle,
        parent: parents.get(record.plugin.id)?.get(parentKind(kind) ?? ''),
        platform: platformAccess(kind, scoped.handle, options.platform),
        slots: createPluginExtensionSlotAccess(contributions, lineages, {
          kind,
          enabledPluginIds: enabled,
        }),
        ...scopePeersOf(registry, coordinator.peerInvoker, record.plugin),
        ...scopePresentationOf(registry, coordinator.sessionPresenter, record.plugin),
        ...scopeSessionControlOf(registry, coordinator.sessionControl, record.plugin),
      });
      resources.push(manageScopeResource(record.plugin, resource));
      assertOpeningGenerationsActive(registry, handles);
    }
    assertOpeningGenerationsActive(registry, handles);
    const opened = new OpenedScope(
      coordinator,
      kind,
      options,
      parents,
      handles,
      lineages,
      resources,
      releaseParent,
    );
    coordinator.scopes.add(opened);
    return opened;
  } catch (error) {
    for (const scoped of handles.values()) {
      scoped.epoch.expire();
    }
    try {
      return await rollbackScopeResources(resources, error);
    } finally {
      releaseParent?.();
    }
  }
}

const DEPTH = { user: 0, workspace: 1, session: 2, run: 3 } as const;

class ScopeCoordinator {
  readonly scopes = new Set<OpenedScope>();
  #operations: Promise<void> | undefined;

  peerInvoker: PluginPeerControlInvoker | undefined;
  sessionPresenter: PluginDataScopeRuntimeOptions['sessionPresenter'];
  sessionControl: PluginDataScopeRuntimeOptions['sessionControl'];
  constructor(readonly registry: PluginContributionRegistry) {
    registry.onActivate((plugin) => this.attachGeneration(plugin));
    registry.onDrain((plugin) => this.drainGeneration(plugin));
  }

  runExclusive<T>(operation: () => Promise<T>): Promise<T> {
    const running =
      this.#operations === undefined ? operation() : this.#operations.then(operation, operation);
    const barrier = running.then(
      () => undefined,
      () => undefined,
    );
    this.#operations = barrier;
    void barrier.then(() => {
      if (this.#operations === barrier) {
        this.#operations = undefined;
      }
    });
    return running;
  }

  private async attachGeneration(plugin: PluginIdentity): Promise<() => Promise<void>> {
    await this.runExclusive(async () => {
      const ordered = [...this.scopes].sort((left, right) => DEPTH[left.kind] - DEPTH[right.kind]);
      try {
        for (const scope of ordered) {
          await scope.attachPlugin(plugin);
        }
      } catch (error) {
        try {
          await this.drainGeneration(plugin);
        } catch (rollbackError) {
          throw new PluginActivationRollbackError(
            [error, rollbackError],
            `插件 ${plugin.id} 的数据作用域附加失败，且逆层级回滚未能完整收场。`,
            error,
          );
        }
        throw error;
      }
    });
    return () => this.drainGeneration(plugin);
  }

  private async drainGeneration(plugin: PluginIdentity): Promise<void> {
    const ordered = [...this.scopes].sort((left, right) => DEPTH[right.kind] - DEPTH[left.kind]);
    await drainPluginScopes(ordered, plugin);
  }
}

class OpenedScope implements PluginOpenedDataScope {
  #acceptingChildren = true;
  #children = 0;
  #childrenDrained: Promise<void> = Promise.resolve();
  #resolveChildren: (() => void) | undefined;
  #quiescing: Promise<void> | undefined;
  #closing: Promise<void> | undefined;
  readonly #attachments = new Set<Promise<void>>();
  readonly #quiescedPlugins = new Map<string, Promise<void>>();
  readonly #closedPlugins = new Map<string, Promise<void>>();

  constructor(
    readonly coordinator: ScopeCoordinator,
    readonly kind: PluginDataScopeKind,
    readonly options: OpenScopeOptions,
    readonly parents: ScopeLineage,
    readonly handles: Map<string, ScopedHandle>,
    readonly lineages: Map<string, ReadonlyMap<string, PluginDataScopeHandle>>,
    readonly resources: ManagedScopeResource[],
    readonly releaseParent?: () => void,
  ) {}

  get extensionSlots(): ReturnType<typeof createPluginExtensionSlotAccess> {
    const enabled = new Set<string>();
    for (const [id, scoped] of this.handles) {
      try {
        if (
          this.coordinator.registry.generationState(scoped.handle.assertActive().plugin) ===
          'active'
        ) {
          enabled.add(id);
        }
      } catch {
        // 已失效 generation 不得阻断同一 scope 内仍然 active 的其他插件。
      }
    }
    return createPluginExtensionSlotAccess(
      this.options.contributions ?? this.coordinator.registry,
      this.lineages,
      {
        kind: this.kind,
        enabledPluginIds: enabled,
      },
    );
  }

  scopeOf(pluginId: string): PluginDataScopeHandle {
    const handle = this.handles.get(pluginId)?.handle;
    if (handle === undefined) {
      throw new Error(`插件 ${pluginId} 在 ${this.kind} 作用域中未激活。`);
    }
    return handle;
  }

  readyScopeOf(pluginId: string): Promise<PluginDataScopeHandle> {
    return this.coordinator.runExclusive(async () => this.scopeOf(pluginId));
  }

  async openChild<K extends PluginDataScopeKind>(
    kind: K,
    options: OpenScopeOptions,
  ): Promise<OpenedScope> {
    const release = this.retainChild();
    try {
      return await openScope(this.coordinator, kind, options, this.lineages, release);
    } catch (error) {
      release();
      throw error;
    }
  }

  close(): Promise<void> {
    this.#closing ??= this.closeOnce();
    return this.#closing;
  }

  quiesce(): Promise<void> {
    this.#quiescing ??= this.quiesceOnce();
    return this.#quiescing;
  }

  attachPlugin(plugin: PluginIdentity): Promise<void> {
    const attaching = this.attachPluginOnce(plugin);
    this.#attachments.add(attaching);
    void attaching.finally(() => this.#attachments.delete(attaching)).catch(() => undefined);
    return attaching;
  }

  private async attachPluginOnce(plugin: PluginIdentity): Promise<void> {
    if (
      !this.#acceptingChildren ||
      this.options.contributions !== undefined ||
      this.options.enabledPluginIds?.has(plugin.id) === false
    ) {
      return;
    }
    const current = this.handles.get(plugin.id);
    try {
      if (current?.handle.assertActive().plugin.generation === plugin.generation) {
        return;
      }
    } catch {
      // 已 drain 的旧代由新代原地替换；旧引用仍持有自己的 expired epoch。
    }
    const parent = this.parents.get(plugin.id)?.get(parentKind(this.kind) ?? '');
    if (this.kind !== 'user' && parent === undefined) {
      return;
    }
    const scoped = createScopedDataHandle(plugin, this.kind, this.options.id, parent);
    const lineage = new Map([
      ...(this.parents.get(plugin.id) ?? []),
      [this.kind, scoped.handle] as const,
    ]);
    const opened: ManagedScopeResource[] = [];
    this.handles.set(plugin.id, scoped);
    this.lineages.set(plugin.id, lineage);
    try {
      const records = this.coordinator.registry
        .list('lifecycle')
        .filter(
          (record) =>
            record.plugin.id === plugin.id && record.plugin.generation === plugin.generation,
        );
      for (const record of records) {
        const hook = scopeHookOf(lifecycleContributionOf(record.value, plugin.id), this.kind);
        if (hook === undefined) {
          continue;
        }
        const resource = await hook({
          kind: this.kind,
          scope: scoped.handle,
          parent,
          platform: platformAccess(this.kind, scoped.handle, this.options.platform),
          slots: this.extensionSlots,
          ...scopePeersOf(this.coordinator.registry, this.coordinator.peerInvoker, record.plugin),
          ...scopePresentationOf(
            this.coordinator.registry,
            this.coordinator.sessionPresenter,
            record.plugin,
          ),
          ...scopeSessionControlOf(
            this.coordinator.registry,
            this.coordinator.sessionControl,
            record.plugin,
          ),
        });
        opened.push(manageScopeResource(plugin, resource));
        scoped.handle.assertActive();
        if (!this.#acceptingChildren) {
          throw new Error(`${this.kind} 插件作用域正在关闭。`);
        }
      }
      if (this.coordinator.registry.generationState(plugin) !== 'active') {
        throw new Error(`插件 ${plugin.id} 的 generation 在作用域附加期间不再 active。`);
      }
      this.resources.push(...opened);
    } catch (error) {
      scoped.epoch.expire();
      if (this.handles.get(plugin.id) === scoped) {
        this.handles.delete(plugin.id);
        this.lineages.delete(plugin.id);
      }
      await rollbackScopeResources(opened, error);
    }
  }

  invalidatePlugin(
    plugin: PluginIdentity,
  ): { quiesce(): Promise<void>; close(): Promise<void> } | undefined {
    const key = `${plugin.id}\0${plugin.generation}`;
    const existing = this.#closedPlugins.get(key);
    if (existing !== undefined) {
      return {
        quiesce: () => this.#quiescedPlugins.get(key) ?? Promise.resolve(),
        close: () => existing,
      };
    }
    const scoped = this.handles.get(plugin.id);
    if (scoped === undefined) {
      return undefined;
    }
    let generation: number;
    try {
      generation = scoped.handle.assertActive().plugin.generation;
    } catch {
      return undefined;
    }
    if (generation !== plugin.generation) {
      return undefined;
    }
    scoped.epoch.expire();
    const resources = this.resources.filter(
      (resource) =>
        resource.plugin.id === plugin.id && resource.plugin.generation === plugin.generation,
    );
    return {
      quiesce: () => {
        const quiescing = this.#quiescedPlugins.get(key) ?? quiesceScopeResources(resources);
        this.#quiescedPlugins.set(key, quiescing);
        return quiescing;
      },
      close: () => {
        const closing = this.#closedPlugins.get(key) ?? closeScopeResources(resources);
        this.#closedPlugins.set(key, closing);
        return closing;
      },
    };
  }

  private retainChild(): () => void {
    if (!this.#acceptingChildren) {
      throw new Error(`${this.kind} 插件作用域正在关闭。`);
    }
    if (this.#children === 0) {
      this.#childrenDrained = new Promise((resolve) => {
        this.#resolveChildren = resolve;
      });
    }
    this.#children += 1;
    let released = false;
    return () => {
      if (released) {
        return;
      }
      released = true;
      this.#children -= 1;
      if (this.#children === 0) {
        this.#resolveChildren?.();
        this.#resolveChildren = undefined;
      }
    };
  }

  private async closeOnce(): Promise<void> {
    const errors: unknown[] = [];
    try {
      await this.quiesce();
    } catch (error) {
      errors.push(error);
    }
    try {
      await this.#childrenDrained;
    } catch (error) {
      errors.push(error);
    }
    try {
      await closeScopeResources(this.resources);
    } catch (error) {
      errors.push(error);
    } finally {
      this.coordinator.scopes.delete(this);
      this.releaseParent?.();
    }
    if (errors.length > 0) {
      throw new AggregateError(errors, '插件作用域释放失败。');
    }
  }

  private async quiesceOnce(): Promise<void> {
    this.#acceptingChildren = false;
    for (const scoped of this.handles.values()) {
      scoped.epoch.expire();
    }
    await Promise.allSettled([...this.#attachments]);
    await quiesceScopeResources(this.resources);
  }
}

export function createPluginDataScopeRuntime(
  registry: PluginContributionRegistry,
  options: PluginDataScopeRuntimeOptions = {},
): PluginDataScopeRuntime {
  const coordinator = new ScopeCoordinator(registry);
  coordinator.peerInvoker = options.peerInvoker;
  coordinator.sessionPresenter = options.sessionPresenter;
  coordinator.sessionControl = options.sessionControl;
  return Object.freeze({
    async openUser(options: OpenScopeOptions): Promise<PluginUserScope> {
      return userScope(await openScope(coordinator, 'user', options, new Map()));
    },
  });
}

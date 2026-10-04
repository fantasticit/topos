import type {
  PluginDataScopeHandle,
  PluginDataScopeKind,
  PluginIdentity,
  PluginLifecycleContribution,
  PluginScopeContext,
  PluginScopeResource,
} from '@topos/plugin-node-api';

import type { PluginContributionRegistry } from './contribution-registry.js';
import { resolvePluginGraph } from './dependency-graph.js';
import { createScopedDataHandle, platformAccess } from './data-scope-access.js';
import { drainPluginScopes } from './data-scope-drain.js';
import { userScope } from './data-scope-facades.js';
import { createPluginExtensionSlotAccess } from './extension-slots.js';

export type PluginPlatformCapabilities = Readonly<Record<string, object>>;

export interface OpenScopeOptions {
  readonly id: string;
  readonly platform: PluginPlatformCapabilities;
  readonly enabledPluginIds?: ReadonlySet<string>;
}

interface ManagedResource {
  readonly plugin: PluginIdentity;
  close(): Promise<void>;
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
  close(): Promise<void>;
}

function lifecycleOf(value: unknown, pluginId: string): PluginLifecycleContribution {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new TypeError(`插件 ${pluginId} 的生命周期贡献无效。`);
  }
  return value as PluginLifecycleContribution;
}

type ScopeHook = (
  context: PluginScopeContext<PluginDataScopeKind>,
) => PluginScopeResource | Promise<PluginScopeResource>;

function hookOf(
  contribution: PluginLifecycleContribution,
  kind: PluginDataScopeKind,
): ScopeHook | undefined {
  if (kind === 'user') {
    return contribution.openUser as ScopeHook | undefined;
  }
  if (kind === 'workspace') {
    return contribution.openWorkspace as ScopeHook | undefined;
  }
  if (kind === 'session') {
    return contribution.openSession as ScopeHook | undefined;
  }
  return contribution.openRun as ScopeHook | undefined;
}

function managedResource(plugin: PluginIdentity, resource: PluginScopeResource): ManagedResource {
  let closing: Promise<void> | undefined;
  return Object.freeze({
    plugin,
    close() {
      closing ??= Promise.resolve().then(() => resource.close());
      return closing;
    },
  });
}

async function closeResources(resources: readonly ManagedResource[]): Promise<void> {
  const errors: unknown[] = [];
  for (const opened of [...resources].reverse()) {
    try {
      await opened.close();
    } catch (error) {
      errors.push(error);
    }
  }
  if (errors.length > 0) {
    throw new AggregateError(errors, `插件数据作用域释放失败：${String(errors.length)} 项。`);
  }
}

function pluginsFor(
  registry: PluginContributionRegistry,
  enabledPluginIds?: ReadonlySet<string>,
): ReadonlyMap<string, PluginIdentity> {
  const active = registry
    .activePlugins()
    .filter((plugin) => enabledPluginIds === undefined || enabledPluginIds.has(plugin.id));
  const manifested = active.flatMap((plugin) => {
    const manifest = registry.manifestOf(plugin);
    return manifest === undefined ? [] : [manifest];
  });
  const graph = resolvePluginGraph(manifested);
  if (graph.blocked.length > 0) {
    const issue = graph.blocked[0]!;
    throw new Error(
      `插件 ${issue.pluginId} 的数据作用域依赖无效：${issue.code} (${issue.dependencyId})。`,
    );
  }
  const byId = new Map(active.map((plugin) => [plugin.id, plugin]));
  const ordered = [
    ...graph.ordered.map((manifest) => byId.get(manifest.id)!),
    ...active.filter((plugin) => registry.manifestOf(plugin) === undefined),
  ];
  return new Map(ordered.map((plugin) => [plugin.id, plugin]));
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
  const handles = new Map<string, ScopedHandle>();
  const resources: ManagedResource[] = [];
  try {
    const plugins = pluginsFor(registry, options.enabledPluginIds);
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
    const lifecycles = [...registry.list('lifecycle')].sort(
      (left, right) =>
        (pluginOrder.get(left.plugin.id) ?? Number.MAX_SAFE_INTEGER) -
        (pluginOrder.get(right.plugin.id) ?? Number.MAX_SAFE_INTEGER),
    );
    for (const record of lifecycles) {
      const scoped = handles.get(record.plugin.id);
      if (scoped === undefined) {
        continue;
      }
      const hook = hookOf(lifecycleOf(record.value, record.plugin.id), kind);
      if (hook === undefined) {
        continue;
      }
      const resource = await hook({
        kind,
        scope: scoped.handle,
        parent: parents.get(record.plugin.id)?.get(parentKind(kind) ?? ''),
        platform: platformAccess(kind, scoped.handle, options.platform),
        slots: createPluginExtensionSlotAccess(registry, lineages, {
          kind,
          enabledPluginIds: enabled,
        }),
      });
      resources.push(managedResource(record.plugin, resource));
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
      await closeResources(resources);
    } finally {
      releaseParent?.();
    }
    throw error;
  }
}

const DEPTH = { user: 0, workspace: 1, session: 2, run: 3 } as const;

class ScopeCoordinator {
  readonly scopes = new Set<OpenedScope>();
  #operations: Promise<void> | undefined;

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
          throw new AggregateError(
            [error, rollbackError],
            `插件 ${plugin.id} 的数据作用域附加失败，且逆层级回滚未能完整收场。`,
            { cause: error },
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
  #closing: Promise<void> | undefined;
  readonly #attachments = new Set<Promise<void>>();
  readonly #closedPlugins = new Map<string, Promise<void>>();

  constructor(
    readonly coordinator: ScopeCoordinator,
    readonly kind: PluginDataScopeKind,
    readonly options: OpenScopeOptions,
    readonly parents: ScopeLineage,
    readonly handles: Map<string, ScopedHandle>,
    readonly lineages: Map<string, ReadonlyMap<string, PluginDataScopeHandle>>,
    readonly resources: ManagedResource[],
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
    return createPluginExtensionSlotAccess(this.coordinator.registry, this.lineages, {
      kind: this.kind,
      enabledPluginIds: enabled,
    });
  }

  scopeOf(pluginId: string): PluginDataScopeHandle {
    const handle = this.handles.get(pluginId)?.handle;
    if (handle === undefined) {
      throw new Error(`插件 ${pluginId} 在 ${this.kind} 作用域中未激活。`);
    }
    return handle;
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

  attachPlugin(plugin: PluginIdentity): Promise<void> {
    const attaching = this.attachPluginOnce(plugin);
    this.#attachments.add(attaching);
    void attaching.finally(() => this.#attachments.delete(attaching)).catch(() => undefined);
    return attaching;
  }

  private async attachPluginOnce(plugin: PluginIdentity): Promise<void> {
    if (!this.#acceptingChildren || this.options.enabledPluginIds?.has(plugin.id) === false) {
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
    const opened: ManagedResource[] = [];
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
        const hook = hookOf(lifecycleOf(record.value, plugin.id), this.kind);
        if (hook === undefined) {
          continue;
        }
        const resource = await hook({
          kind: this.kind,
          scope: scoped.handle,
          parent,
          platform: platformAccess(this.kind, scoped.handle, this.options.platform),
          slots: this.extensionSlots,
        });
        opened.push(managedResource(plugin, resource));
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
      await closeResources(opened);
      throw error;
    }
  }

  invalidatePlugin(plugin: PluginIdentity): (() => Promise<void>) | undefined {
    const key = `${plugin.id}\0${plugin.generation}`;
    const existing = this.#closedPlugins.get(key);
    if (existing !== undefined) {
      return () => existing;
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
    return () => {
      const closing = closeResources(
        this.resources.filter(
          (resource) =>
            resource.plugin.id === plugin.id && resource.plugin.generation === plugin.generation,
        ),
      );
      this.#closedPlugins.set(key, closing);
      return closing;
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
    this.#acceptingChildren = false;
    for (const scoped of this.handles.values()) {
      scoped.epoch.expire();
    }
    const errors: unknown[] = [];
    try {
      await Promise.allSettled([...this.#attachments]);
      await this.#childrenDrained;
      await closeResources(this.resources);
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
}

export function createPluginDataScopeRuntime(
  registry: PluginContributionRegistry,
): PluginDataScopeRuntime {
  const coordinator = new ScopeCoordinator(registry);
  return Object.freeze({
    async openUser(options: OpenScopeOptions): Promise<PluginUserScope> {
      return userScope(await openScope(coordinator, 'user', options, new Map()));
    },
  });
}

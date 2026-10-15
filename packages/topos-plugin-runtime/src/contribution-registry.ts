import type { PluginIdentity } from '@topos/plugin-node-api';
import type { ToposPluginManifest } from '@topos/plugin-contract';

import { PluginActivationRollbackError } from './activation-failure.js';
import type { PluginActivationFailureState } from './activation.js';
import type {
  PluginProjectionDroppedListener,
  PluginProjectionDroppedNotice,
} from './projection-diagnostics.js';

export interface OwnedPluginContribution {
  readonly plugin: PluginIdentity;
  readonly kind: string;
  readonly id: string;
  readonly value: unknown;
  readonly declaration?: unknown;
}

export interface PluginContributionRegistry {
  /** 记录完整受信目录中的 manifest；停用或撤销不得释放其槽所有权。 */
  declareManifest(manifest: ToposPluginManifest): void;
  manifests(): readonly ToposPluginManifest[];
  register(
    plugin: PluginIdentity,
    kind: string,
    id: string,
    value: unknown,
    declaration?: unknown,
  ): () => void;
  list(kind?: string): readonly OwnedPluginContribution[];
  beginActivation(plugin: PluginIdentity, manifest?: ToposPluginManifest): void;
  completeActivation(plugin: PluginIdentity): Promise<void>;
  failActivation(plugin: PluginIdentity, state?: PluginActivationFailureState): void;
  generationState(plugin: PluginIdentity): PluginGenerationState;
  activePlugins(): readonly PluginIdentity[];
  manifestOf(plugin: PluginIdentity): ToposPluginManifest | undefined;
  onActivate(handler: PluginGenerationActivateHandler): () => void;
  onDrain(handler: PluginGenerationDrainHandler): () => void;
  drain(
    plugin: PluginIdentity,
    options?: PluginGenerationDrainOptions,
  ): Promise<PluginGenerationDrainResult>;
  /** 激活期登记的投影守卫经它报「投影被丢弃」；组合根没接出口时为空操作。 */
  projectionDropped?(notice: PluginProjectionDroppedNotice): void;
}

export interface PluginContributionRegistryOptions {
  /** 插件投影被守卫丢弃时的诊断出口（只带插件身份与事件类型，不带载荷）。 */
  readonly onProjectionDropped?: PluginProjectionDroppedListener;
}

export type PluginGenerationState =
  'activating' | 'active' | 'draining' | 'disabled' | 'disabled-with-leaks' | 'failed';

export interface PluginGenerationDrainOptions {
  readonly deadlineMs?: number;
}

export interface PluginGenerationDrainResult {
  readonly plugin: PluginIdentity;
  readonly state: Extract<PluginGenerationState, 'disabled' | 'disabled-with-leaks'>;
  readonly errors: readonly unknown[];
}

export type PluginGenerationDrainHandler = (plugin: PluginIdentity) => void | Promise<void>;
export type PluginGenerationActivationRollback = () => void | Promise<void>;
export type PluginGenerationActivateHandler = (
  plugin: PluginIdentity,
) => void | PluginGenerationActivationRollback | Promise<void | PluginGenerationActivationRollback>;

function contributionKey(plugin: PluginIdentity, kind: string, id: string): string {
  return `${plugin.id}\0${plugin.generation}\0${kind}\0${id}`;
}

function generationKey(plugin: PluginIdentity): string {
  return `${plugin.id}\0${plugin.generation}`;
}

function activePluginsOf(
  records: ReadonlyMap<string, OwnedPluginContribution>,
  states: ReadonlyMap<string, PluginGenerationState>,
  manifests: ReadonlyMap<string, ToposPluginManifest>,
): readonly PluginIdentity[] {
  const plugins = new Map<string, PluginIdentity>();
  for (const record of records.values()) {
    // generation 0 专用于停用行为后仍常驻的静态兼容入口，
    // 它不是可被运行装配、排空或热更新的插件 generation。
    if (record.plugin.generation > 0 && states.get(generationKey(record.plugin)) === 'active') {
      plugins.set(generationKey(record.plugin), record.plugin);
    }
  }
  for (const [key, manifest] of manifests) {
    if (states.get(key) !== 'active' || plugins.has(key)) {
      continue;
    }
    const separator = key.lastIndexOf('\0');
    const generation = Number(key.slice(separator + 1));
    if (generation === 0) {
      continue;
    }
    plugins.set(key, {
      id: manifest.id,
      version: manifest.version,
      generation,
    });
  }
  return Object.freeze(
    [...plugins.values()].sort((left, right) => left.id.localeCompare(right.id)),
  );
}

function ownedContribution(
  plugin: PluginIdentity,
  kind: string,
  id: string,
  value: unknown,
  declaration: unknown,
): OwnedPluginContribution {
  return Object.freeze({
    plugin,
    kind,
    id,
    value,
    ...(declaration === undefined ? {} : { declaration }),
  });
}

async function notifyGenerationActivated(
  plugin: PluginIdentity,
  states: Map<string, PluginGenerationState>,
  handlers: ReadonlySet<PluginGenerationActivateHandler>,
): Promise<void> {
  const rollbacks: PluginGenerationActivationRollback[] = [];
  try {
    for (const handler of handlers) {
      const rollback = await handler(plugin);
      if (rollback !== undefined) {
        rollbacks.push(rollback);
      }
    }
  } catch (error) {
    states.set(generationKey(plugin), 'failed');
    const rollbackErrors: unknown[] = [];
    for (const rollback of [...rollbacks].reverse()) {
      try {
        await rollback();
      } catch (rollbackError) {
        rollbackErrors.push(rollbackError);
      }
    }
    if (rollbackErrors.length > 0) {
      throw new PluginActivationRollbackError(
        [error, ...rollbackErrors],
        `插件 ${plugin.id} 的数据作用域附加失败，且回滚期间发生 ${String(rollbackErrors.length)} 个错误。`,
        error,
      );
    }
    throw error;
  }
}

function addContribution(
  records: Map<string, OwnedPluginContribution>,
  states: Map<string, PluginGenerationState>,
  plugin: PluginIdentity,
  kind: string,
  id: string,
  value: unknown,
  declaration?: unknown,
): () => void {
  const key = contributionKey(plugin, kind, id);
  if (records.has(key)) {
    throw new Error(`插件 ${plugin.id} 重复注册贡献 ${kind}:${id}。`);
  }
  records.set(key, ownedContribution(plugin, kind, id, value, declaration));
  if (!states.has(generationKey(plugin))) {
    states.set(generationKey(plugin), 'active');
  }
  let revoked = false;
  return () => {
    if (!revoked) {
      revoked = true;
      records.delete(key);
    }
  };
}

function failGenerationActivation(
  states: Map<string, PluginGenerationState>,
  plugin: PluginIdentity,
  state: PluginActivationFailureState,
): void {
  const key = generationKey(plugin);
  const failedState =
    states.get(key) === 'disabled-with-leaks' || state === 'disabled-with-leaks'
      ? 'disabled-with-leaks'
      : 'failed';
  states.set(key, failedState);
}

function drainGeneration(
  plugin: PluginIdentity,
  options: PluginGenerationDrainOptions,
  states: Map<string, PluginGenerationState>,
  drains: Map<string, Promise<PluginGenerationDrainResult>>,
  handlers: ReadonlySet<PluginGenerationDrainHandler>,
): Promise<PluginGenerationDrainResult> {
  const key = generationKey(plugin);
  const existing = drains.get(key);
  if (existing !== undefined) {
    return existing;
  }
  states.set(key, 'draining');
  const settled = Promise.allSettled(
    [...handlers].map((handler) => {
      try {
        return Promise.resolve(handler(plugin));
      } catch (error) {
        return Promise.reject(error);
      }
    }),
  );
  const deadlineMs = options.deadlineMs ?? 5_000;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<'timeout'>((resolve) => {
    timer = setTimeout(() => resolve('timeout'), Math.max(0, deadlineMs));
  });
  const draining = Promise.race([settled, timeout]).then((result) => {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
    const errors =
      result === 'timeout'
        ? [new Error(`插件 ${plugin.id} 的 generation 排空超过 ${deadlineMs}ms。`)]
        : result.flatMap((settled) => (settled.status === 'rejected' ? [settled.reason] : []));
    const state = errors.length === 0 ? 'disabled' : 'disabled-with-leaks';
    states.set(key, state);
    return Object.freeze({ plugin, state, errors: Object.freeze(errors) });
  });
  drains.set(key, draining);
  return draining;
}

export function createPluginContributionRegistry(
  options: PluginContributionRegistryOptions = {},
): PluginContributionRegistry {
  const records = new Map<string, OwnedPluginContribution>();
  const states = new Map<string, PluginGenerationState>();
  const drains = new Map<string, Promise<PluginGenerationDrainResult>>();
  const activateHandlers = new Set<PluginGenerationActivateHandler>();
  const handlers = new Set<PluginGenerationDrainHandler>();
  const manifests = new Map<string, ToposPluginManifest>();
  const catalogManifests = new Map<string, ToposPluginManifest>();
  return Object.freeze({
    projectionDropped(notice: PluginProjectionDroppedNotice) {
      options.onProjectionDropped?.(notice);
    },
    declareManifest(manifest: ToposPluginManifest) {
      catalogManifests.set(manifest.id, manifest);
    },
    manifests() {
      return Object.freeze(
        [...catalogManifests.values()].sort((left, right) => left.id.localeCompare(right.id)),
      );
    },
    register(
      plugin: PluginIdentity,
      kind: string,
      id: string,
      value: unknown,
      declaration?: unknown,
    ) {
      return addContribution(records, states, plugin, kind, id, value, declaration);
    },
    list(kind?: string) {
      return Object.freeze(
        [...records.values()]
          .filter((record) => kind === undefined || record.kind === kind)
          .sort((left, right) => {
            const owner = left.plugin.id.localeCompare(right.plugin.id);
            return owner === 0 ? left.id.localeCompare(right.id) : owner;
          }),
      );
    },
    beginActivation(plugin: PluginIdentity, manifest?: ToposPluginManifest) {
      if (manifest !== undefined) {
        catalogManifests.set(manifest.id, manifest);
        manifests.set(generationKey(plugin), manifest);
      }
      states.set(generationKey(plugin), 'activating');
    },
    async completeActivation(plugin: PluginIdentity) {
      if (states.get(generationKey(plugin)) !== 'activating') {
        throw new Error(`插件 ${plugin.id} 的 generation 不在 activating 状态。`);
      }
      states.set(generationKey(plugin), 'active');
      await notifyGenerationActivated(plugin, states, activateHandlers);
    },
    failActivation(plugin: PluginIdentity, state: PluginActivationFailureState = 'failed') {
      failGenerationActivation(states, plugin, state);
    },
    generationState(plugin: PluginIdentity) {
      return states.get(generationKey(plugin)) ?? 'disabled';
    },
    activePlugins() {
      return activePluginsOf(records, states, manifests);
    },
    manifestOf(plugin: PluginIdentity) {
      return manifests.get(generationKey(plugin));
    },
    onActivate(handler: PluginGenerationActivateHandler) {
      activateHandlers.add(handler);
      return () => activateHandlers.delete(handler);
    },
    onDrain(handler: PluginGenerationDrainHandler) {
      handlers.add(handler);
      return () => handlers.delete(handler);
    },
    drain(plugin: PluginIdentity, options: PluginGenerationDrainOptions = {}) {
      return drainGeneration(plugin, options, states, drains, handlers);
    },
  });
}

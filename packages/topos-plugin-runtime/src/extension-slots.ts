import type {
  PluginDataScopeHandle,
  PluginExtensionSlotAccess,
  PluginIdentity,
  PluginSlotLease,
} from '@topos/plugin-node-api';

import type {
  OwnedPluginContribution,
  PluginContributionRegistry,
} from './contribution-registry.js';

export interface PluginSlotDescriptor {
  readonly cardinality: 'one' | 'many';
  readonly scope: 'process' | 'workspace' | 'session' | 'run';
}

export interface PluginSlotConsumer {
  readonly plugin: PluginIdentity;
  readonly value: unknown;
}

export interface MaterializedPluginSlot {
  readonly id: string;
  readonly owner: PluginIdentity;
  readonly descriptor: PluginSlotDescriptor;
  readonly consumers: readonly PluginSlotConsumer[];
}

export class PluginSlotLeaseExpiredError extends Error {
  readonly code = 'SCOPE_EXPIRED';

  constructor() {
    super('插件槽租约已经释放或其所属作用域已经关闭。');
    this.name = 'PluginSlotLeaseExpiredError';
  }
}

export class PluginSlotScopeError extends Error {
  readonly code = 'SLOT_SCOPE_MISMATCH';

  constructor(id: string, slot: PluginSlotDescriptor['scope'], current: string) {
    super(`扩展槽 ${id} 属于 ${slot} 作用域，不能从 ${current} 作用域向下引用。`);
    this.name = 'PluginSlotScopeError';
  }
}

type SlotScopeHandles = ReadonlyMap<
  string,
  PluginDataScopeHandle | ReadonlyMap<string, PluginDataScopeHandle>
>;

export interface PluginExtensionSlotAccessOptions {
  readonly kind?: 'process' | 'user' | 'workspace' | 'session' | 'run';
  readonly enabledPluginIds?: ReadonlySet<string>;
}

const SCOPE_RANK = { process: 0, user: 1, workspace: 2, session: 3, run: 4 } as const;

function handleFor(
  scopes: SlotScopeHandles | undefined,
  pluginId: string,
  kind: PluginSlotDescriptor['scope'],
): PluginDataScopeHandle | undefined {
  const found = scopes?.get(pluginId);
  if (found === undefined || 'assertActive' in found) {
    return found;
  }
  return found.get(kind);
}

function isSlotDescriptor(value: unknown): value is PluginSlotDescriptor {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const record = value as Readonly<Record<string, unknown>>;
  return (
    (record.cardinality === 'one' || record.cardinality === 'many') &&
    (record.scope === 'process' ||
      record.scope === 'workspace' ||
      record.scope === 'session' ||
      record.scope === 'run')
  );
}

function descriptorOf(contribution: OwnedPluginContribution): PluginSlotDescriptor {
  if (!isSlotDescriptor(contribution.value)) {
    throw new Error(`插件 ${contribution.plugin.id} 的扩展槽 ${contribution.id} 描述符无效。`);
  }
  return Object.freeze({ ...contribution.value });
}

export function materializePluginSlots(
  registry: PluginContributionRegistry | undefined,
): readonly MaterializedPluginSlot[] {
  if (registry === undefined) {
    return Object.freeze([]);
  }
  const provided = registry
    .list('provided-slot')
    .filter((record) => registry.generationState(record.plugin) === 'active');
  const consumers = registry
    .list('consumed-slot')
    .filter((record) => registry.generationState(record.plugin) === 'active');
  const duplicate = provided.find(
    (slot, index) => provided.findIndex((candidate) => candidate.id === slot.id) !== index,
  );
  if (duplicate !== undefined) {
    throw new Error(`扩展槽 ${duplicate.id} 被多个插件提供。`);
  }
  return Object.freeze(
    provided.map((slot) => {
      const descriptor = descriptorOf(slot);
      const matched = consumers
        .filter((consumer) => consumer.id === slot.id)
        .map((consumer) => Object.freeze({ plugin: consumer.plugin, value: consumer.value }));
      if (descriptor.cardinality === 'one' && matched.length > 1) {
        throw new Error(`扩展槽 ${slot.id} 只允许一个实现，当前收到 ${matched.length} 个。`);
      }
      return Object.freeze({
        id: slot.id,
        owner: slot.plugin,
        descriptor,
        consumers: Object.freeze(matched),
      });
    }),
  );
}

/** 把运行时注册表封成插件可读、不可写且不泄露注册表本身的槽访问面。 */
export function createPluginExtensionSlotAccess(
  registry: PluginContributionRegistry | undefined,
  scopes?: SlotScopeHandles,
  options: PluginExtensionSlotAccessOptions = {},
): PluginExtensionSlotAccess {
  return Object.freeze({
    consumers(id: string): readonly PluginSlotLease[] {
      const slot = materializePluginSlots(registry).find((candidate) => candidate.id === id);
      if (slot === undefined) {
        return Object.freeze([]);
      }
      const current = options.kind ?? 'process';
      if (SCOPE_RANK[slot.descriptor.scope] > SCOPE_RANK[current]) {
        throw new PluginSlotScopeError(id, slot.descriptor.scope, current);
      }
      const enabled = options.enabledPluginIds;
      if (enabled !== undefined && !enabled.has(slot.owner.id)) {
        return Object.freeze([]);
      }
      return Object.freeze(
        slot.consumers
          .filter((consumer) => enabled === undefined || enabled.has(consumer.plugin.id))
          .map((consumer) => {
            let released = false;
            const scope = handleFor(scopes, consumer.plugin.id, slot.descriptor.scope);
            if (slot.descriptor.scope !== 'process' && scope === undefined) {
              throw new PluginSlotScopeError(id, slot.descriptor.scope, current);
            }
            return Object.freeze({
              owner: consumer.plugin,
              ...(scope === undefined ? {} : { scope: scope.assertActive() }),
              value(): unknown {
                if (released) {
                  throw new PluginSlotLeaseExpiredError();
                }
                scope?.assertActive();
                if (
                  registry?.generationState(slot.owner) !== 'active' ||
                  registry.generationState(consumer.plugin) !== 'active'
                ) {
                  throw new PluginSlotLeaseExpiredError();
                }
                const active = registry
                  ?.list('consumed-slot')
                  .some(
                    (record) =>
                      record.plugin.id === consumer.plugin.id &&
                      record.plugin.generation === consumer.plugin.generation &&
                      record.id === id &&
                      record.value === consumer.value,
                  );
                if (active !== true) {
                  throw new PluginSlotLeaseExpiredError();
                }
                return consumer.value;
              },
              release(): void {
                released = true;
              },
            });
          }),
      );
    },
  });
}

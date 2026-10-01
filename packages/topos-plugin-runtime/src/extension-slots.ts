import type { PluginExtensionSlotAccess, PluginIdentity } from '@topos/plugin-node-api';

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
  const provided = registry.list('provided-slot');
  const consumers = registry.list('consumed-slot');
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
): PluginExtensionSlotAccess {
  return Object.freeze({
    consumers(id: string) {
      const slot = materializePluginSlots(registry).find((candidate) => candidate.id === id);
      return Object.freeze(
        (slot?.consumers ?? []).map((consumer) =>
          Object.freeze({ pluginId: consumer.plugin.id, value: consumer.value }),
        ),
      );
    },
  });
}

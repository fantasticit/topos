import type {
  AuxiliaryModelBindingAccess,
  PluginAuxiliaryModelAccess,
} from '@topos/plugin-node-api';

import type {
  OwnedPluginContribution,
  PluginContributionRegistry,
} from './contribution-registry.js';
import { assertPluginContributionGenerationActive } from './contribution-generation-snapshot.js';

function ownerSlotKeys(
  registry: PluginContributionRegistry,
  record: OwnedPluginContribution,
): ReadonlySet<string> {
  return new Set(
    (registry.manifestOf(record.plugin)?.capability.modelSlots ?? []).flatMap((slot) => {
      if (typeof slot !== 'object' || slot === null || Array.isArray(slot)) {
        return [];
      }
      const key = (slot as Readonly<Record<string, unknown>>).key;
      return typeof key === 'string' ? [key] : [];
    }),
  );
}

function guardEmbeddingPort(
  registry: PluginContributionRegistry,
  record: OwnedPluginContribution,
  port: NonNullable<ReturnType<AuxiliaryModelBindingAccess['embedding']>>,
) {
  return Object.freeze({
    id: port.id,
    async embed(...args: Parameters<typeof port.embed>) {
      assertPluginContributionGenerationActive(registry, record.plugin, record);
      const result = await port.embed(...args);
      assertPluginContributionGenerationActive(registry, record.plugin, record);
      return result;
    },
  });
}

function guardPromptCompletion(
  registry: PluginContributionRegistry,
  record: OwnedPluginContribution,
  completion: NonNullable<ReturnType<AuxiliaryModelBindingAccess['completePrompt']>>,
) {
  return async (...args: Parameters<typeof completion>): Promise<string> => {
    assertPluginContributionGenerationActive(registry, record.plugin, record);
    const result = await completion(...args);
    assertPluginContributionGenerationActive(registry, record.plugin, record);
    return result;
  };
}

/** 由不可伪造的 contribution owner 身份裁剪；插件不能自报 owner 或槽集合。 */
export function ownerAuxiliaryModelAccess(
  registry: PluginContributionRegistry,
  record: OwnedPluginContribution,
  access?: AuxiliaryModelBindingAccess,
): PluginAuxiliaryModelAccess {
  const allowed = ownerSlotKeys(registry, record);
  const facade: PluginAuxiliaryModelAccess = {
    embedding(key: string, options?: Parameters<PluginAuxiliaryModelAccess['embedding']>[1]) {
      assertPluginContributionGenerationActive(registry, record.plugin, record);
      if (!allowed.has(key) || access === undefined) {
        return undefined;
      }
      const port = access.embedding(key, options);
      assertPluginContributionGenerationActive(registry, record.plugin, record);
      return port === undefined ? undefined : guardEmbeddingPort(registry, record, port);
    },
    completePrompt(
      key: string,
      options?: Parameters<PluginAuxiliaryModelAccess['completePrompt']>[1],
    ) {
      assertPluginContributionGenerationActive(registry, record.plugin, record);
      if (!allowed.has(key) || access === undefined) {
        return undefined;
      }
      const completion = access.completePrompt(key, options);
      assertPluginContributionGenerationActive(registry, record.plugin, record);
      return completion === undefined
        ? undefined
        : guardPromptCompletion(registry, record, completion);
    },
  };
  return Object.freeze(facade);
}

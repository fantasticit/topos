import type {
  AuxiliaryModelBindingAccess,
  BoundModelAdapter,
  BoundModelCall,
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
  const contribution = record.value as Readonly<Record<string, unknown>>;
  const declared = new Set(
    Array.isArray(contribution.auxiliaryModelSlots)
      ? contribution.auxiliaryModelSlots.filter((key): key is string => typeof key === 'string')
      : [],
  );
  return new Set(
    (registry.manifestOf(record.plugin)?.capability.modelSlots ?? []).flatMap((slot) => {
      if (typeof slot !== 'object' || slot === null || Array.isArray(slot)) {
        return [];
      }
      const key = (slot as Readonly<Record<string, unknown>>).key;
      return typeof key === 'string' && declared.has(key) ? [key] : [];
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

/** 由不可伪造的 owner 与当前 run contribution 的显式消费声明共同裁剪。 */
export function ownerAuxiliaryModelAccess(
  registry: PluginContributionRegistry,
  record: OwnedPluginContribution,
  access?: AuxiliaryModelBindingAccess,
): PluginAuxiliaryModelAccess {
  const allowed = ownerSlotKeys(registry, record);
  const facade: PluginAuxiliaryModelAccess = {
    bind<Request, Result>(
      key: string,
      adapter: BoundModelAdapter<Request, Result>,
    ): BoundModelCall<Request, Result> | undefined {
      assertPluginContributionGenerationActive(registry, record.plugin, record);
      if (!allowed.has(key) || access === undefined) {
        return undefined;
      }
      const call = access.bind(key, adapter);
      assertPluginContributionGenerationActive(registry, record.plugin, record);
      return call === undefined
        ? undefined
        : async (request, signal) => {
            assertPluginContributionGenerationActive(registry, record.plugin, record);
            const result = await call(request, signal);
            assertPluginContributionGenerationActive(registry, record.plugin, record);
            return result;
          };
    },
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

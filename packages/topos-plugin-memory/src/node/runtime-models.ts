import { readFile } from 'node:fs/promises';
import {
  embeddingProviderFor,
  promptCompletionFor,
  type AgentConfig,
  type PluginRuntimeServices,
} from '@topos/core';
import { MEMORY_EMBEDDING_MODEL_SLOT, MEMORY_ORGANIZER_MODEL_SLOT } from '../model-slots.js';
import { createMemoryOrganizer, MEMORY_ORGANIZER_PROMPT_FILE } from '../organizer-model.js';
import type { MemoryOrganizer } from '../organizer.js';
import type { EmbeddingProvider } from '../recall.js';

export async function memoryModelPorts(
  services: PluginRuntimeServices,
  config: AgentConfig,
  signal?: AbortSignal,
): Promise<{
  readonly embedding: EmbeddingProvider | undefined;
  readonly organizer: MemoryOrganizer | undefined;
  readonly contextWindowTokens: number | undefined;
}> {
  const doc = await services.modelProfiles?.();
  const profile = doc?.profiles.find((one) => one.id === (config.modelProfileId ?? doc.currentId));
  const transport = services.auxiliaryModelTransport;
  if (doc === undefined || transport === undefined) {
    return {
      embedding: undefined,
      organizer: undefined,
      contextWindowTokens: profile?.contextWindow,
    };
  }
  const embedding = embeddingProviderFor(doc, MEMORY_EMBEDDING_MODEL_SLOT.key, transport, {
    signal,
  });
  const own = services.configuration?.('topos.memory');
  const enabled =
    (own?.memoryProposals ?? services.configuration?.('desktop')?.memoryProposals) === true;
  const complete = enabled
    ? promptCompletionFor(doc, MEMORY_ORGANIZER_MODEL_SLOT.key, transport)
    : undefined;
  const organizer =
    complete === undefined
      ? undefined
      : createMemoryOrganizer({
          instructions: await readFile(MEMORY_ORGANIZER_PROMPT_FILE, 'utf8'),
          complete,
        });
  return { embedding, organizer, contextWindowTokens: profile?.contextWindow };
}

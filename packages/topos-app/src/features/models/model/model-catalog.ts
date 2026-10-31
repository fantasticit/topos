import { validateThinking, type ThinkingConfig } from '@topos/core/thinking';
import {
  type CatalogCandidate,
  type ModelCatalogListing,
  type ModelFactSource,
  type ModelKind,
  type ModelModality,
  type ModelThinkingFacts,
} from '@/platform/host/contracts/model-listings.js';

const FACT_SOURCES: readonly ModelFactSource[] = [
  'manual',
  'endpoint',
  'catalog',
  'canonical',
  'name',
];

export function factSourcesOf(raw: unknown): Readonly<Record<string, ModelFactSource>> {
  if (typeof raw !== 'object' || raw === null) {
    return {};
  }
  return Object.fromEntries(
    Object.entries(raw).filter((entry): entry is [string, ModelFactSource] =>
      FACT_SOURCES.includes(entry[1] as ModelFactSource),
    ),
  );
}

export function modalitiesOf(raw: unknown): ModelModality[] {
  return (Array.isArray(raw) ? raw : []).filter(
    (entry): entry is ModelModality =>
      entry === 'text' || entry === 'image' || entry === 'audio' || entry === 'video',
  );
}

export function thinkingFactsOf(raw: unknown): ModelThinkingFacts | undefined {
  if (typeof raw !== 'object' || raw === null) {
    return undefined;
  }
  const facts = raw as Record<string, unknown>;
  return {
    ...(Array.isArray(facts.levels)
      ? { levels: facts.levels.filter((one): one is string => typeof one === 'string') }
      : {}),
    ...(facts.toggle === true ? { toggle: true } : {}),
    ...(facts.budget === true ? { budget: true } : {}),
  };
}

const KINDS: readonly ModelKind[] = [
  'chat',
  'embedding',
  'rerank',
  'image',
  'video',
  'speech',
  'transcription',
  'realtime',
  'unknown',
];

function numberField(key: string, value: unknown): Record<string, number> {
  return typeof value === 'number' ? { [key]: value } : {};
}

function stringField(key: string, value: unknown): Record<string, string> {
  return typeof value === 'string' && value !== '' ? { [key]: value } : {};
}

function suggestedThinkingOf(raw: unknown): { readonly suggestedThinking?: ThinkingConfig } {
  if (raw === undefined) {
    return {};
  }
  try {
    return { suggestedThinking: validateThinking(raw) };
  } catch {
    return {};
  }
}

function candidateOf(value: Record<string, unknown> & { id: string }): CatalogCandidate {
  const thinking = thinkingFactsOf(value.thinking);
  return {
    id: value.id,
    ...stringField('displayName', value.displayName),
    kind: KINDS.includes(value.kind as ModelKind) ? (value.kind as ModelKind) : 'unknown',
    ...(Array.isArray(value.inputModalities)
      ? { inputModalities: modalitiesOf(value.inputModalities) }
      : {}),
    ...(Array.isArray(value.outputModalities)
      ? { outputModalities: modalitiesOf(value.outputModalities) }
      : {}),
    ...numberField('contextWindow', value.contextWindow),
    ...numberField('maxOutputTokens', value.maxOutputTokens),
    ...numberField('dimensions', value.dimensions),
    ...(typeof value.toolCalls === 'boolean' ? { toolCalls: value.toolCalls } : {}),
    ...(thinking === undefined ? {} : { thinking }),
    ...stringField('releaseDate', value.releaseDate),
    sources: factSourcesOf(value.sources),
    ...stringField('purpose', value.purpose),
    hasConsumer: value.hasConsumer !== false,
    ...suggestedThinkingOf(value.suggestedThinking),
    configuredCount: Number(value.configuredCount) || 0,
  };
}

export function catalogListingOf(raw: unknown): ModelCatalogListing {
  const listing = (typeof raw === 'object' && raw !== null ? raw : {}) as {
    entries?: unknown;
    degraded?: unknown;
    catalogVersion?: unknown;
  };
  const rows = Array.isArray(listing.entries) ? (listing.entries as unknown[]) : [];
  return {
    entries: rows.flatMap((row) => {
      if (typeof row !== 'object' || row === null) {
        return [];
      }
      const value = row as Record<string, unknown>;
      return typeof value.id === 'string' ? [candidateOf({ ...value, id: value.id })] : [];
    }),
    ...stringField('degraded', listing.degraded),
    ...stringField('catalogVersion', listing.catalogVersion),
  };
}

/** 手动输入的 ID：什么都不知道，用途由用户选。 */
export function manualCandidate(id: string): CatalogCandidate {
  return { id, kind: 'unknown', sources: {}, hasConsumer: true, configuredCount: 0 };
}

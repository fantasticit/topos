/**
 * 读 `/models` 的响应。各家在标准字段之外塞的容量字段名不统一，这里集中归一；
 * 认不出来的字段就是没有，不猜。形状完全不对时返回空列表，由调用方走手动添加。
 */
import type { ModelCatalogEntry } from '../types.js';

type Raw = Readonly<Record<string, unknown>>;

const MODALITIES: readonly string[] = ['text', 'image', 'audio', 'video'];

function isRaw(value: unknown): value is Raw {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function capacity(...candidates: readonly unknown[]): number | undefined {
  return candidates.find(
    (value): value is number => typeof value === 'number' && Number.isInteger(value) && value > 0,
  );
}

function label(...candidates: readonly unknown[]): string | undefined {
  return candidates.find((value): value is string => typeof value === 'string' && value.length > 0);
}

function nested(entry: Raw, key: string): Raw {
  const value = entry[key];
  return isRaw(value) ? value : {};
}

function inputModalitiesOf(entry: Raw): ModelCatalogEntry['inputModalities'] {
  const raw = [
    nested(entry, 'architecture').input_modalities,
    entry.input_modalities,
    nested(entry, 'modalities').input,
  ].find(Array.isArray) as readonly unknown[] | undefined;
  const known = raw?.filter((value): value is 'text' => MODALITIES.includes(value as string));
  return known === undefined || known.length === 0 ? undefined : known;
}

function entryOf(key: string | undefined, entry: Raw): ModelCatalogEntry | undefined {
  /* 映射形态下键才是请求要用的 ID，条目里的 `id` 可能是规范名。 */
  const id = label(key, entry.id);
  if (id === undefined) {
    return undefined;
  }
  const limit = nested(entry, 'limit');
  const ownedBy = label(entry.owned_by);
  const displayName = label(entry.name, entry.display_name, entry.displayName);
  const contextWindow = capacity(
    entry.contextWindow,
    entry.context_window,
    entry.context_length,
    entry.max_input_tokens,
    limit.context,
  );
  const maxOutputTokens = capacity(
    entry.maxOutputTokens,
    entry.max_output_tokens,
    entry.maxTokens,
    entry.max_tokens,
    limit.output,
    nested(entry, 'top_provider').max_completion_tokens,
  );
  const inputModalities = inputModalitiesOf(entry);
  return {
    id,
    ...(ownedBy === undefined ? {} : { ownedBy }),
    ...(displayName === undefined ? {} : { displayName }),
    ...(contextWindow === undefined ? {} : { contextWindow }),
    ...(maxOutputTokens === undefined ? {} : { maxOutputTokens }),
    ...(inputModalities === undefined ? {} : { inputModalities }),
  };
}

export function parseModelListing(body: unknown): readonly ModelCatalogEntry[] {
  if (!isRaw(body)) {
    return [];
  }
  const listed: readonly (readonly [string | undefined, unknown])[] = Array.isArray(body.data)
    ? body.data.map((raw: unknown) => [undefined, raw] as const)
    : Object.entries(isRaw(body.models) ? body.models : {});
  return listed.flatMap(([key, raw]) => {
    const entry = isRaw(raw) ? entryOf(key, raw) : undefined;
    return entry === undefined ? [] : [entry];
  });
}

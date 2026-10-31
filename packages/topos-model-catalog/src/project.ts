import { kindOfRawModel } from './classify.js';
import { hostOf, shortIdOf } from './ids.js';
import type {
  CatalogModality,
  CatalogProvider,
  CatalogRecord,
  CatalogSnapshot,
  ModelKind,
} from './types.js';

/** models.dev 的公开数据地址。自动更新与生成脚本读的是同一份。 */
export const MODELS_DEV_URL = 'https://models.dev/api.json';

/** 产品预设会连到的提供商；其余转售商的记录只用于补全跨提供商索引。 */
const PRESET_PROVIDERS: readonly string[] = [
  'openai',
  'deepseek',
  'zhipuai',
  'zai',
  'moonshotai',
  'moonshotai-cn',
  'alibaba',
  'alibaba-cn',
  'volcengine',
  'siliconflow',
  'siliconflow-cn',
  'openrouter',
  'groq',
  'xai',
  'mistral',
  'togetherai',
  'google',
];

const CORE_MODALITIES: readonly string[] = ['text', 'image', 'audio', 'video'];

type RawRecord = Readonly<Record<string, unknown>>;

function isRecord(value: unknown): value is RawRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function modalitiesOf(raw: unknown): readonly CatalogModality[] | undefined {
  if (!Array.isArray(raw)) {
    return undefined;
  }
  const known = raw.filter((value): value is CatalogModality => CORE_MODALITIES.includes(value));
  return known.length === 0 ? undefined : known;
}

function positive(value: unknown): number | undefined {
  return typeof value === 'number' && value > 0 ? value : undefined;
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}

function thinkingOf(raw: RawRecord): CatalogRecord['r'] {
  if (raw.reasoning !== true) {
    return raw.reasoning === false ? false : undefined;
  }
  const options = Array.isArray(raw.reasoning_options)
    ? raw.reasoning_options.filter(isRecord)
    : [];
  const effort = options.find((option) => option.type === 'effort');
  const levels = Array.isArray(effort?.values)
    ? effort.values.filter((value) => typeof value === 'string')
    : [];
  return {
    ...(levels.length === 0 ? {} : { l: levels }),
    ...(options.some((option) => option.type === 'toggle') ? { g: true as const } : {}),
    ...(options.some((option) => option.type === 'budget_tokens') ? { b: true as const } : {}),
  };
}

/** 这几类模型的 `limit` 在资料里是占位或别的含义，不是上下文与输出 token。 */
const UNSIZED_KINDS: readonly ModelKind[] = ['image', 'video', 'speech', 'transcription'];

function capacityOf(kind: ModelKind, limit: RawRecord): Pick<CatalogRecord, 'c' | 'm' | 'e'> {
  if (UNSIZED_KINDS.includes(kind)) {
    return {};
  }
  const context = positive(limit.context);
  const output = positive(limit.output);
  const contextPart = context === undefined ? {} : { c: context };
  /* 嵌入模型的 `limit.output` 在这份数据里是向量维度，重排序模型没有输出上限这回事。 */
  if (kind === 'embedding') {
    return { ...contextPart, ...(output === undefined ? {} : { e: output }) };
  }
  if (kind === 'rerank' || output === undefined) {
    return contextPart;
  }
  return { ...contextPart, m: output };
}

function recordOf(id: string, raw: RawRecord): CatalogRecord {
  const modalities = isRecord(raw.modalities) ? raw.modalities : {};
  const input = modalitiesOf(modalities.input);
  const output = modalitiesOf(modalities.output);
  const kind = kindOfRawModel(text(raw.type), output);
  const name = text(raw.name);
  const thinking = thinkingOf(raw);
  const release = text(raw.release_date);
  return {
    k: kind,
    ...(name === undefined || name === id ? {} : { n: name }),
    ...(input === undefined ? {} : { i: input }),
    ...(output === undefined ? {} : { o: output }),
    ...capacityOf(kind, isRecord(raw.limit) ? raw.limit : {}),
    ...(typeof raw.tool_call === 'boolean' ? { t: raw.tool_call } : {}),
    ...(thinking === undefined ? {} : { r: thinking }),
    ...(release === undefined ? {} : { d: release }),
  };
}

interface Occurrence {
  readonly record: CatalogRecord;
  readonly canonical: string | undefined;
}

function providerEntries(raw: unknown): readonly (readonly [string, RawRecord])[] {
  if (!isRecord(raw)) {
    throw new TypeError('模型资料不是对象。');
  }
  const entries = Object.entries(raw).filter((entry): entry is [string, RawRecord] => {
    return isRecord(entry[1]) && isRecord(entry[1].models);
  });
  if (entries.length === 0) {
    throw new TypeError('模型资料里没有任何提供商。');
  }
  return entries;
}

function modelsOf(provider: RawRecord): readonly (readonly [string, RawRecord])[] {
  return Object.entries(provider.models as RawRecord).filter(
    (entry): entry is [string, RawRecord] => isRecord(entry[1]),
  );
}

function canonicalOwners(entries: readonly (readonly [string, RawRecord])[]): ReadonlySet<string> {
  const owners = new Set<string>();
  for (const [, provider] of entries) {
    for (const [, model] of modelsOf(provider)) {
      const owner = text(model.canonical_model_id)?.split('/')[0];
      if (owner !== undefined) {
        owners.add(owner);
      }
    }
  }
  return owners;
}

function minOf(values: readonly (number | undefined)[]): number | undefined {
  const known = values.filter((value) => value !== undefined);
  return known.length === 0 ? undefined : Math.min(...known);
}

function mergedRecord(records: readonly CatalogRecord[]): CatalogRecord {
  const context = minOf(records.map((record) => record.c));
  const output = minOf(records.map((record) => record.m));
  return {
    ...(records[0] as CatalogRecord),
    ...(context === undefined ? {} : { c: context }),
    ...(output === undefined ? {} : { m: output }),
  };
}

/** 同 ID 下出现最多的、且确实指得到原厂记录的 `canonical_model_id`。 */
function ownerReference(
  occurrences: readonly Occurrence[],
  providers: Readonly<Record<string, CatalogProvider>>,
): string | undefined {
  const counts = new Map<string, number>();
  for (const { canonical } of occurrences) {
    if (canonical !== undefined) {
      counts.set(canonical, (counts.get(canonical) ?? 0) + 1);
    }
  }
  const ranked = [...counts].sort((left, right) => right[1] - left[1]);
  return ranked.find(([canonical]) => {
    const slash = canonical.indexOf('/');
    return providers[canonical.slice(0, slash)]?.models[canonical.slice(slash + 1)] !== undefined;
  })?.[0];
}

function sharedIndex(
  occurrences: ReadonlyMap<string, readonly Occurrence[]>,
  providers: Readonly<Record<string, CatalogProvider>>,
): Readonly<Record<string, CatalogRecord | string>> {
  const shared: Record<string, CatalogRecord | string> = {};
  for (const [short, found] of occurrences) {
    shared[short] =
      ownerReference(found, providers) ?? mergedRecord(found.map((one) => one.record));
  }
  return shared;
}

function hostsOf(provider: RawRecord): readonly string[] | undefined {
  const host = hostOf(text(provider.api));
  return host === undefined ? undefined : [host];
}

/**
 * 把 models.dev 的 `api.json` 投影成快照。生成脚本与自动更新走同一个函数，
 * 所以线上下载的结果与随包快照结构一致。形状不对时抛 `TypeError`。
 */
export function projectModelsDev(
  raw: unknown,
  version: string,
  options: { readonly keep?: readonly string[] } = {},
): CatalogSnapshot {
  const entries = providerEntries(raw);
  const keep = new Set([...PRESET_PROVIDERS, ...(options.keep ?? []), ...canonicalOwners(entries)]);
  const providers: Record<string, CatalogProvider> = {};
  const occurrences = new Map<string, Occurrence[]>();
  for (const [providerId, provider] of entries) {
    const models: Record<string, CatalogRecord> = {};
    for (const [id, model] of modelsOf(provider)) {
      const record = recordOf(id, model);
      models[id] = record;
      const short = shortIdOf(id);
      const found = occurrences.get(short) ?? [];
      found.push({ record, canonical: text(model.canonical_model_id) });
      occurrences.set(short, found);
    }
    if (keep.has(providerId)) {
      const hosts = hostsOf(provider);
      providers[providerId] = { ...(hosts === undefined ? {} : { hosts }), models };
    }
  }
  return { schema: 1, version, providers, shared: sharedIndex(occurrences, providers) };
}

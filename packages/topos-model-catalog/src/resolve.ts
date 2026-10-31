import { kindFromName } from './classify.js';
import { hostOf, shortIdOf, withoutDateSuffix } from './ids.js';
import type {
  CatalogRecord,
  CatalogSnapshot,
  EndpointFacts,
  FactSource,
  ModelFacts,
  ModelThinkingFacts,
  ProviderLocator,
} from './types.js';

/** 渠道 `providerId` 与资料库提供商键不同的那几个。 */
const PROVIDER_ALIASES: Readonly<Record<string, string>> = {
  zhipu: 'zhipuai',
  moonshot: 'moonshotai-cn',
  dashscope: 'alibaba-cn',
  bailian: 'alibaba-cn',
  together: 'togetherai',
};

/** 资料里没写 `api` 的提供商，地址从这里认。 */
const KNOWN_HOSTS: Readonly<Record<string, string>> = {
  'api.openai.com': 'openai',
  'api.groq.com': 'groq',
  'api.x.ai': 'xai',
  'api.mistral.ai': 'mistral',
  'api.together.xyz': 'togetherai',
  'api.together.ai': 'togetherai',
  'generativelanguage.googleapis.com': 'google',
  'api.anthropic.com': 'anthropic',
};

function hostIndexOf(snapshot: CatalogSnapshot): ReadonlyMap<string, string> {
  const hosts = new Map(Object.entries(KNOWN_HOSTS));
  for (const [id, provider] of Object.entries(snapshot.providers)) {
    for (const host of provider.hosts ?? []) {
      hosts.set(host, id);
    }
  }
  return hosts;
}

export function matchProvider(
  snapshot: CatalogSnapshot,
  locator: ProviderLocator,
): string | undefined {
  const raw = locator.providerId;
  const id = raw === undefined ? undefined : (PROVIDER_ALIASES[raw] ?? raw);
  if (id !== undefined && snapshot.providers[id] !== undefined) {
    return id;
  }
  const host = hostOf(locator.baseUrl);
  const matched = host === undefined ? undefined : hostIndexOf(snapshot).get(host);
  return matched !== undefined && snapshot.providers[matched] !== undefined ? matched : undefined;
}

export function providerModelIds(
  snapshot: CatalogSnapshot,
  locator: ProviderLocator,
): readonly string[] {
  const id = matchProvider(snapshot, locator);
  return id === undefined ? [] : Object.keys(snapshot.providers[id]?.models ?? {});
}

function sharedRecord(snapshot: CatalogSnapshot, key: string): CatalogRecord | undefined {
  const entry = snapshot.shared[key];
  if (typeof entry !== 'string') {
    return entry;
  }
  const slash = entry.indexOf('/');
  return snapshot.providers[entry.slice(0, slash)]?.models[entry.slice(slash + 1)];
}

function canonicalRecord(snapshot: CatalogSnapshot, remoteId: string): CatalogRecord | undefined {
  const short = shortIdOf(remoteId);
  return sharedRecord(snapshot, short) ?? sharedRecord(snapshot, withoutDateSuffix(short));
}

function thinkingOf(record: CatalogRecord): ModelThinkingFacts | undefined {
  if (record.r === undefined || record.r === false) {
    return undefined;
  }
  return {
    ...(record.r.l === undefined ? {} : { levels: record.r.l }),
    ...(record.r.g === true ? { toggle: true } : {}),
    ...(record.r.b === true ? { budget: true } : {}),
  };
}

function factsOfRecord(record: CatalogRecord): Partial<Omit<ModelFacts, 'sources'>> {
  const thinking = thinkingOf(record);
  return {
    kind: record.k,
    ...(record.n === undefined ? {} : { displayName: record.n }),
    ...(record.i === undefined ? {} : { inputModalities: record.i }),
    ...(record.o === undefined ? {} : { outputModalities: record.o }),
    ...(record.c === undefined ? {} : { contextWindow: record.c }),
    ...(record.m === undefined ? {} : { maxOutputTokens: record.m }),
    ...(record.e === undefined ? {} : { dimensions: record.e }),
    ...(record.t === undefined ? {} : { toolCalls: record.t }),
    ...(thinking === undefined ? {} : { thinking }),
    ...(record.d === undefined ? {} : { releaseDate: record.d }),
  };
}

function presentFields(facts: object): readonly string[] {
  return Object.entries(facts)
    .filter(([, value]) => value !== undefined)
    .map(([key]) => key);
}

interface ResolvedLayer {
  readonly facts: Partial<Omit<ModelFacts, 'sources'>>;
  readonly sources: Readonly<Record<string, FactSource>>;
}

function recordLayer(snapshot: CatalogSnapshot, input: ResolveInput): ResolvedLayer | undefined {
  const providerId = matchProvider(snapshot, input);
  const exact = providerId === undefined ? undefined : snapshot.providers[providerId];
  const hit = exact?.models[input.remoteId];
  const record = hit ?? canonicalRecord(snapshot, input.remoteId);
  if (record === undefined) {
    return undefined;
  }
  const source: FactSource = hit === undefined ? 'canonical' : 'catalog';
  const facts = factsOfRecord(record);
  const fields = [...presentFields(facts), ...(record.r === false ? ['thinking'] : [])];
  return { facts, sources: Object.fromEntries(fields.map((field) => [field, source])) };
}

function endpointLayer(remoteId: string, endpoint: EndpointFacts | undefined): ResolvedLayer {
  const facts: ResolvedLayer['facts'] = {
    /* 不少网关把 ID 原样填进 name，那不是显示名。 */
    ...(endpoint?.displayName === undefined || endpoint.displayName === remoteId
      ? {}
      : { displayName: endpoint.displayName }),
    ...(endpoint?.contextWindow === undefined ? {} : { contextWindow: endpoint.contextWindow }),
    ...(endpoint?.maxOutputTokens === undefined
      ? {}
      : { maxOutputTokens: endpoint.maxOutputTokens }),
    ...(endpoint?.inputModalities === undefined
      ? {}
      : { inputModalities: endpoint.inputModalities }),
  };
  return {
    facts,
    sources: Object.fromEntries(presentFields(facts).map((field) => [field, 'endpoint'])),
  };
}

export interface ResolveInput extends ProviderLocator {
  readonly remoteId: string;
  readonly endpoint?: EndpointFacts | undefined;
}

/**
 * 逐字段解析一个模型的资料：端点 > 提供商精确命中 > 跨提供商 > 名称（仅用途）。
 * 什么都没有的字段保持缺席，这里不产出任何缺省值。
 */
export function resolveModelFacts(snapshot: CatalogSnapshot, input: ResolveInput): ModelFacts {
  const record = recordLayer(snapshot, input);
  const endpoint = endpointLayer(input.remoteId, input.endpoint);
  const named = kindFromName(input.remoteId);
  const kind = record?.facts.kind ?? named;
  return {
    ...record?.facts,
    ...endpoint.facts,
    kind,
    sources: {
      ...(record === undefined && named !== 'unknown' ? { kind: 'name' as const } : {}),
      ...record?.sources,
      ...endpoint.sources,
    },
  };
}

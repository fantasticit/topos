import {
  memoryContextEvent,
  type MemoryContextEvent,
  type MemoryContextPayload,
  type MemoryRecallReason,
} from './events.js';
import { searchMemory, tokenizeMemoryText } from './search.js';
import { memoryIdentityOf } from './identity.js';
import {
  type MemoryRecord,
  type MemoryRecordV2,
  type MemoryRepository,
  type MemoryScope,
} from './types.js';

export interface EmbeddingProvider {
  readonly id: string;
  embed(texts: readonly string[], signal?: AbortSignal): Promise<readonly (readonly number[])[]>;
}

export interface EmbeddingVectorCache {
  get(key: string): readonly number[] | undefined;
  set(key: string, vector: readonly number[]): void;
}

/** 派生向量可以重建；LRU 上限防止长生命周期宿主随记忆总量无限增长。 */
export function createEmbeddingVectorCache(maxEntries = 2048): EmbeddingVectorCache {
  if (!Number.isInteger(maxEntries) || maxEntries < 1) {
    throw new Error('embedding cache maxEntries 必须是正整数');
  }
  const values = new Map<string, readonly number[]>();
  return {
    get(key) {
      const value = values.get(key);
      if (value !== undefined) {
        values.delete(key);
        values.set(key, value);
      }
      return value;
    },
    set(key, vector) {
      values.delete(key);
      values.set(key, vector);
      if (values.size > maxEntries) {
        const oldest = values.keys().next().value as string | undefined;
        if (oldest !== undefined) {
          values.delete(oldest);
        }
      }
    },
  };
}

export interface ReciprocalRank {
  readonly id: string;
  readonly score: number;
}

export interface MemoryRecallCandidate {
  readonly record: MemoryRecordV2;
  readonly reasons: readonly MemoryRecallReason[];
  readonly score: number;
}

export interface MemoryRecallResult {
  readonly event: MemoryContextEvent;
  readonly payload: MemoryContextPayload;
  readonly selected: readonly MemoryRecallCandidate[];
  readonly candidates: readonly MemoryRecallCandidate[];
}

export interface MemoryRecordReference {
  readonly scope: MemoryScope;
  readonly id: string;
  readonly revision: number;
}

export interface MemoryCandidateIndexResult {
  /** 索引必须返回所有可见的 always 活动头。 */
  readonly always: readonly MemoryRecordReference[];
  /** 已按词法相关性排序的 relevant 活动头。 */
  readonly lexical: readonly MemoryRecordReference[];
}

/** 可删除、可重建的候选索引；返回的引用仍须回到权威仓储校验和水合。 */
export interface MemoryCandidateIndex {
  readonly id: string;
  candidates(input: {
    readonly query: string;
    readonly scopes: readonly MemoryScope[];
  }): Promise<MemoryCandidateIndexResult>;
}

export interface RecallMemoriesOptions {
  readonly repository: MemoryRepository;
  readonly query: string;
  readonly runId: string;
  readonly turnId: string;
  readonly contextWindowTokens?: number | undefined;
  readonly budgetTokens?: number | undefined;
  readonly embedding?: EmbeddingProvider | undefined;
  readonly embeddingCache?: EmbeddingVectorCache | undefined;
  readonly candidateIndex?: MemoryCandidateIndex | undefined;
  readonly embeddingTimeoutMs?: number | undefined;
  readonly at?: number | undefined;
}

const RRF_K = 60;
const SCOPE_SPECIFICITY: Readonly<Record<MemoryScope, number>> = {
  user: 0,
  workspace: 1,
  session: 2,
  run: 3,
};
const RENDER_SCOPE_ORDER: readonly MemoryScope[] = ['user', 'workspace', 'session', 'run'];

export function memoryContextBudget(contextWindowTokens: number | undefined): number {
  if (contextWindowTokens === undefined || !Number.isFinite(contextWindowTokens)) {
    return 1024;
  }
  return Math.min(2048, Math.max(512, Math.floor(contextWindowTokens * 0.05)));
}

/** RRF 只接收名次。分数不同量纲的检索器在这里没有直接比较的入口。 */
export function reciprocalRankFusion(rankings: readonly (readonly string[])[]): ReciprocalRank[] {
  const scores = new Map<string, number>();
  for (const ranking of rankings) {
    ranking.forEach((id, index) => {
      scores.set(id, (scores.get(id) ?? 0) + 1 / (RRF_K + index + 1));
    });
  }
  return [...scores.entries()]
    .map(([id, score]) => ({ id, score }))
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
}

function lexicalRecord(record: MemoryRecordV2): MemoryRecord {
  return {
    id: record.id,
    scope: record.scope,
    text: record.text,
    tags: record.tags,
    source: record.source === 'organizer' ? undefined : record.source,
    at: record.updatedAt,
  };
}

function normalized(text: string): string {
  return text.normalize('NFKC').toLowerCase().replace(/\s+/gu, '');
}

function exactReasons(record: MemoryRecordV2, query: string): MemoryRecallReason[] {
  const compact = normalized(query);
  const reasons: MemoryRecallReason[] = [];
  if (compact.includes(normalized(record.id))) {
    reasons.push('id');
  }
  if (record.tags.some((tag) => compact.includes(normalized(tag)))) {
    reasons.push('tag');
  }
  const phrase = tokenizeMemoryText(record.text).some(
    (token) => token.length > 1 && compact.includes(normalized(token)),
  );
  if (phrase) {
    reasons.push('phrase');
  }
  return reasons;
}

function cosine(left: readonly number[], right: readonly number[]): number {
  if (left.length === 0 || left.length !== right.length) {
    return 0;
  }
  let dot = 0;
  let leftNorm = 0;
  let rightNorm = 0;
  for (let index = 0; index < left.length; index += 1) {
    const a = left[index] ?? 0;
    const b = right[index] ?? 0;
    dot += a * b;
    leftNorm += a * a;
    rightNorm += b * b;
  }
  return leftNorm === 0 || rightNorm === 0 ? 0 : dot / Math.sqrt(leftNorm * rightNorm);
}

const defaultEmbeddingCache = createEmbeddingVectorCache();

function embeddingKey(provider: EmbeddingProvider, record: MemoryRecordV2): string {
  return `${provider.id}\u0000${record.text}`;
}

async function embeddingRanking(
  provider: EmbeddingProvider,
  cache: EmbeddingVectorCache,
  query: string,
  records: readonly MemoryRecordV2[],
  timeoutMs: number,
): Promise<readonly string[]> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const pending = records.filter(
    (record) => cache.get(embeddingKey(provider, record)) === undefined,
  );
  const texts = [query, ...pending.map((record) => record.text)];
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error('embedding-timeout'));
    }, timeoutMs);
  });
  try {
    const vectors = await Promise.race([provider.embed(texts, controller.signal), timeout]);
    if (vectors.length !== texts.length) {
      throw new Error('embedding-count-mismatch');
    }
    const queryVector = vectors[0] ?? [];
    pending.forEach((record, index) => {
      cache.set(embeddingKey(provider, record), vectors[index + 1] ?? []);
    });
    return records
      .map((record) => ({
        id: memoryIdentityOf(record),
        score: cosine(queryVector, cache.get(embeddingKey(provider, record)) ?? []),
      }))
      .filter((hit) => hit.score > 0)
      .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
      .map((hit) => hit.id);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

async function snapshotOf(
  repository: MemoryRepository,
): Promise<{ records: MemoryRecordV2[]; fallback: string[]; lexicalRanking?: readonly string[] }> {
  const records: MemoryRecordV2[] = [];
  const fallback: string[] = [];
  for (const scope of RENDER_SCOPE_ORDER) {
    try {
      if (repository.scan === undefined) {
        records.push(...(await repository.list(scope)));
        continue;
      }
      const scan = await repository.scan(scope);
      records.push(...scan.records);
      fallback.push(
        ...scan.problems.map(
          (problem) => `record-unavailable:${problem.scope}:${problem.key}:${problem.code}`,
        ),
      );
    } catch {
      fallback.push(`scope-unavailable:${scope}`);
    }
  }
  return { records, fallback };
}

async function indexedSnapshot(
  repository: MemoryRepository,
  index: MemoryCandidateIndex,
  query: string,
): Promise<{ records: MemoryRecordV2[]; fallback: string[]; lexicalRanking?: readonly string[] }> {
  if (repository.get === undefined) {
    const snapshot = await snapshotOf(repository);
    snapshot.fallback.push(`candidate-index-unavailable:${index.id}`);
    return snapshot;
  }
  try {
    const result = await index.candidates({ query, scopes: RENDER_SCOPE_ORDER });
    const refs = [...result.always, ...result.lexical];
    const hydrated = new Map<string, MemoryRecordV2>();
    const fallback: string[] = [];
    for (const ref of refs) {
      const identity = memoryIdentityOf(ref);
      if (hydrated.has(identity)) {
        continue;
      }
      try {
        const record = await repository.get(ref.scope, ref.id);
        if (record === null || record.revision !== ref.revision) {
          fallback.push(`candidate-index-stale:${ref.scope}:${ref.id}@${ref.revision}`);
          continue;
        }
        hydrated.set(identity, record);
      } catch {
        fallback.push(`record-unavailable:${ref.scope}:${ref.id}:read-failed`);
      }
    }
    return {
      records: [...hydrated.values()],
      fallback,
      lexicalRanking: result.lexical
        .map(memoryIdentityOf)
        .filter((identity) => hydrated.get(identity)?.recall === 'relevant'),
    };
  } catch {
    const snapshot = await snapshotOf(repository);
    snapshot.fallback.unshift(`candidate-index-failed:${index.id}`);
    return snapshot;
  }
}

function candidateOrder(a: MemoryRecallCandidate, b: MemoryRecallCandidate): number {
  const always = Number(b.record.recall === 'always') - Number(a.record.recall === 'always');
  if (always !== 0) {
    return always;
  }
  const scope = SCOPE_SPECIFICITY[b.record.scope] - SCOPE_SPECIFICITY[a.record.scope];
  if (scope !== 0) {
    return scope;
  }
  return (
    b.score - a.score ||
    b.record.updatedAt - a.record.updatedAt ||
    a.record.id.localeCompare(b.record.id)
  );
}

function uniqueCandidates(candidates: readonly MemoryRecallCandidate[]): MemoryRecallCandidate[] {
  const ids = new Set<string>();
  const contents = new Set<string>();
  return [...candidates].sort(candidateOrder).filter((candidate) => {
    const content = normalized(candidate.record.text);
    const identity = memoryIdentityOf(candidate.record);
    if (ids.has(identity) || contents.has(content)) {
      return false;
    }
    ids.add(identity);
    contents.add(content);
    return true;
  });
}

function tokenEstimate(text: string): number {
  let ascii = 0;
  let nonAscii = 0;
  for (const character of text) {
    if (character.codePointAt(0)! <= 0x7f) {
      ascii += 1;
    } else {
      nonAscii += 1;
    }
  }
  return Math.max(1, Math.ceil(ascii / 4 + nonAscii * 1.5));
}

function lineOf(candidate: MemoryRecallCandidate): string {
  const record = candidate.record;
  const tags = record.tags.length === 0 ? '' : ` #${record.tags.join(' #')}`;
  return `- [${record.id}@${record.revision}] (${record.scope}/${record.recall}) ${record.text}${tags}`;
}

function withinBudget(
  candidates: readonly MemoryRecallCandidate[],
  limitTokens: number,
): { selected: MemoryRecallCandidate[]; usedTokens: number; truncated: boolean } {
  const selected: MemoryRecallCandidate[] = [];
  const envelopeTokens = tokenEstimate('<topos-memory-context>\n</topos-memory-context>');
  let usedTokens = envelopeTokens;
  for (const candidate of candidates) {
    const tokens = tokenEstimate(lineOf(candidate));
    if (usedTokens + tokens <= limitTokens) {
      selected.push(candidate);
      usedTokens += tokens;
    }
  }
  return {
    selected,
    usedTokens: selected.length === 0 ? 0 : usedTokens,
    truncated: selected.length < candidates.length,
  };
}

function render(selected: readonly MemoryRecallCandidate[]): string {
  if (selected.length === 0) {
    return '';
  }
  return ['<topos-memory-context>', ...selected.map(lineOf), '</topos-memory-context>'].join('\n');
}

export async function recallMemories(options: RecallMemoriesOptions): Promise<MemoryRecallResult> {
  const snapshot =
    options.candidateIndex === undefined
      ? await snapshotOf(options.repository)
      : await indexedSnapshot(options.repository, options.candidateIndex, options.query);
  const relevant = snapshot.records.filter((record) => record.recall === 'relevant');
  const lexicalHits = searchMemory(relevant.map(lexicalRecord), {
    text: options.query,
    limit: relevant.length,
  }).hits;
  const exact = relevant.filter((record) => exactReasons(record, options.query).length > 0);
  const lexicalRanking = [
    ...new Set([
      ...(snapshot.lexicalRanking ?? lexicalHits.map((hit) => memoryIdentityOf(hit.record))),
      ...exact.map(memoryIdentityOf),
    ]),
  ];
  let semanticRanking: readonly string[] = [];
  if (options.embedding !== undefined && relevant.length > 0) {
    try {
      semanticRanking = await embeddingRanking(
        options.embedding,
        options.embeddingCache ?? defaultEmbeddingCache,
        options.query,
        relevant,
        options.embeddingTimeoutMs ?? 3000,
      );
    } catch (error) {
      snapshot.fallback.push(
        error instanceof Error && error.message === 'embedding-timeout'
          ? 'embedding-timeout'
          : 'embedding-failed',
      );
    }
  }
  const fused = reciprocalRankFusion([lexicalRanking, semanticRanking]);
  const scores = new Map(fused.map((hit) => [hit.id, hit.score]));
  const lexicalIds = new Set(lexicalRanking);
  const semanticIds = new Set(semanticRanking);
  const candidates = uniqueCandidates(
    snapshot.records
      .filter((record) => record.recall === 'always' || scores.has(memoryIdentityOf(record)))
      .map((record) => {
        const identity = memoryIdentityOf(record);
        const reasons: MemoryRecallReason[] = [];
        if (record.recall === 'always') {
          reasons.push('always');
        }
        if (lexicalIds.has(identity)) {
          reasons.push('lexical');
        }
        if (semanticIds.has(identity)) {
          reasons.push('semantic');
        }
        reasons.push(...exactReasons(record, options.query));
        return { record, reasons: [...new Set(reasons)], score: scores.get(identity) ?? 0 };
      }),
  );
  const limitTokens = options.budgetTokens ?? memoryContextBudget(options.contextWindowTokens);
  const budgeted = withinBudget(candidates, limitTokens);
  const selected = [...budgeted.selected].sort(
    (a, b) =>
      RENDER_SCOPE_ORDER.indexOf(a.record.scope) - RENDER_SCOPE_ORDER.indexOf(b.record.scope) ||
      candidateOrder(a, b),
  );
  const payload: MemoryContextPayload = {
    text: render(selected),
    query: options.query,
    runId: options.runId,
    turnId: options.turnId,
    records: selected.map(({ record, reasons }) => ({
      id: record.id,
      revision: record.revision,
      scope: record.scope,
      recall: record.recall,
      source: record.source,
      reasons,
    })),
    budget: {
      limitTokens,
      usedTokens: budgeted.usedTokens,
      truncated: budgeted.truncated,
    },
    fallback: snapshot.fallback,
  };
  return {
    event: memoryContextEvent(payload, options.at),
    payload,
    selected,
    candidates,
  };
}

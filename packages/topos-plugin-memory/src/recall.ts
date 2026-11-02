import { rerankMemoryCandidates, type MemoryReranker } from './rerank.js';
import {
  memoryContextEvent,
  type MemoryContextEvent,
  type MemoryContextPayload,
  type MemoryRecallReason,
} from './events.js';
import { exactReasonsFor } from './exact-recall.js';
import { searchMemory, tokenizeMemoryText } from './search.js';
import { memoryIdentityOf } from './identity.js';
import { memoryLineOf } from './record-line.js';
import {
  type MemoryHit,
  type MemoryRecord,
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
  readonly record: MemoryRecord;
  readonly reasons: readonly MemoryRecallReason[];
  readonly score: number;
  readonly rerankScore?: number;
}

export interface MemoryRecallResult {
  readonly event: MemoryContextEvent;
  readonly payload: MemoryContextPayload;
  readonly selected: readonly MemoryRecallCandidate[];
  readonly candidates: readonly MemoryRecallCandidate[];
}

export interface RecallMemoriesOptions {
  readonly repository: MemoryRepository;
  readonly query: string;
  readonly runId: string;
  readonly turnId: string;
  readonly contextWindowTokens?: number | undefined;
  readonly budgetTokens?: number | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly reranker?: MemoryReranker | undefined;
  readonly rerankTimeoutMs?: number | undefined;
  readonly embedding?: EmbeddingProvider | undefined;
  readonly embeddingCache?: EmbeddingVectorCache | undefined;
  readonly embeddingTimeoutMs?: number | undefined;
  readonly at?: number | undefined;
}

const RRF_K = 60;
/** 热路候选的硬上限；精确命中与 always 不受此上限影响。 */
const AUTO_RECALL_RANKING_LIMIT = 32;
const EXACT_REASON_ORDER: readonly MemoryRecallReason[] = ['id', 'tag', 'phrase'];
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

function normalized(text: string): string {
  return text.normalize('NFKC').toLowerCase().replace(/\s+/gu, '');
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

function embeddingKey(provider: EmbeddingProvider, record: MemoryRecord): string {
  return `${provider.id}\u0000${record.text}`;
}

async function embeddingRanking(
  provider: EmbeddingProvider,
  cache: EmbeddingVectorCache,
  query: string,
  records: readonly MemoryRecord[],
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
): Promise<{ records: MemoryRecord[]; fallback: string[] }> {
  const records: MemoryRecord[] = [];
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

function candidateOrder(a: MemoryRecallCandidate, b: MemoryRecallCandidate): number {
  const always = Number(b.record.recall === 'always') - Number(a.record.recall === 'always');
  if (always !== 0) {
    return always;
  }
  const exact = compareExactSignals(a.reasons, b.reasons);
  if (exact !== 0) {
    return exact;
  }
  const reranked = Number(b.rerankScore !== undefined) - Number(a.rerankScore !== undefined);
  const rerank = reranked || (b.rerankScore ?? 0) - (a.rerankScore ?? 0);
  if (rerank !== 0) {
    return rerank;
  }
  const relevance = b.score - a.score;
  if (relevance !== 0) {
    return relevance;
  }
  const scope = SCOPE_SPECIFICITY[b.record.scope] - SCOPE_SPECIFICITY[a.record.scope];
  if (scope !== 0) {
    return scope;
  }
  return b.record.updatedAt - a.record.updatedAt || a.record.id.localeCompare(b.record.id);
}

function compareExactSignals(
  left: readonly MemoryRecallReason[],
  right: readonly MemoryRecallReason[],
): number {
  for (const reason of EXACT_REASON_ORDER) {
    const delta = Number(right.includes(reason)) - Number(left.includes(reason));
    if (delta !== 0) {
      return delta;
    }
  }
  return 0;
}

interface LexicalAdmission {
  readonly hits: readonly MemoryHit[];
  readonly filteredLowConfidence: number;
  readonly limitedCandidates: number;
}

function admitLexicalHits(hits: readonly MemoryHit[], query: string): LexicalAdmission {
  const queryTermCount = new Set(tokenizeMemoryText(query)).size;
  const minimumMatches = queryTermCount >= 4 ? 2 : 1;
  const topScore = hits[0]?.score;
  const confident = hits.filter(
    (hit) => hit.score === topScore || new Set(hit.matched).size >= minimumMatches,
  );
  return {
    hits: confident.slice(0, AUTO_RECALL_RANKING_LIMIT),
    filteredLowConfidence: hits.length - confident.length,
    limitedCandidates: Math.max(0, confident.length - AUTO_RECALL_RANKING_LIMIT),
  };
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
  return memoryLineOf(candidate.record);
}

function withinBudget(
  candidates: readonly MemoryRecallCandidate[],
  limitTokens: number,
): {
  selected: MemoryRecallCandidate[];
  usedTokens: number;
  truncated: boolean;
  omittedRecords: number;
} {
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
    omittedRecords: candidates.length - selected.length,
  };
}

function render(selected: readonly MemoryRecallCandidate[]): string {
  if (selected.length === 0) {
    return '';
  }
  return ['<topos-memory-context>', ...selected.map(lineOf), '</topos-memory-context>'].join('\n');
}

function rankedCandidates(
  records: readonly MemoryRecord[],
  scores: ReadonlyMap<string, number>,
  exact: ReadonlyMap<string, readonly MemoryRecallReason[]>,
  lexicalRanking: readonly string[],
  semanticRanking: readonly string[],
): MemoryRecallCandidate[] {
  const lexicalIds = new Set(lexicalRanking);
  const semanticIds = new Set(semanticRanking);
  return uniqueCandidates(
    records
      .filter((record) => {
        const identity = memoryIdentityOf(record);
        return record.recall === 'always' || scores.has(identity) || exact.has(identity);
      })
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
        reasons.push(...(exact.get(identity) ?? []));
        return { record, reasons: [...new Set(reasons)], score: scores.get(identity) ?? 0 };
      }),
  );
}

function renderOrder(a: MemoryRecallCandidate, b: MemoryRecallCandidate): number {
  return (
    RENDER_SCOPE_ORDER.indexOf(a.record.scope) - RENDER_SCOPE_ORDER.indexOf(b.record.scope) ||
    candidateOrder(a, b)
  );
}

export async function recallMemories(options: RecallMemoriesOptions): Promise<MemoryRecallResult> {
  const snapshot = await snapshotOf(options.repository);
  const relevant = snapshot.records.filter((record) => record.recall === 'relevant');
  const lexicalHits = searchMemory(relevant, {
    text: options.query,
    limit: relevant.length,
  }).hits;
  const lexical = admitLexicalHits(lexicalHits, options.query);
  const exact = new Map(
    snapshot.records
      .map((record) => [memoryIdentityOf(record), exactReasonsFor(record, options.query)] as const)
      .filter((entry) => entry[1].length > 0),
  );
  const lexicalRanking = lexical.hits.map((hit) => memoryIdentityOf(hit.record));
  let semanticRanking: readonly string[] = [];
  let semanticHits = 0;
  let limitedSemanticCandidates = 0;
  if (options.embedding !== undefined && relevant.length > 0) {
    try {
      const ranking = await embeddingRanking(
        options.embedding,
        options.embeddingCache ?? createEmbeddingVectorCache(),
        options.query,
        relevant,
        options.embeddingTimeoutMs ?? 3000,
      );
      semanticHits = ranking.length;
      semanticRanking = ranking.slice(0, AUTO_RECALL_RANKING_LIMIT);
      limitedSemanticCandidates = Math.max(0, ranking.length - AUTO_RECALL_RANKING_LIMIT);
    } catch (error) {
      snapshot.fallback.push(
        error instanceof Error && error.message === 'embedding-timeout'
          ? 'embedding-timeout'
          : 'embedding-failed',
      );
    }
  }
  const scores =
    semanticRanking.length === 0
      ? new Map(lexical.hits.map((hit) => [memoryIdentityOf(hit.record), hit.score]))
      : new Map(
          reciprocalRankFusion([lexicalRanking, semanticRanking]).map((hit) => [hit.id, hit.score]),
        );
  const initialCandidates = rankedCandidates(
    snapshot.records,
    scores,
    exact,
    lexicalRanking,
    semanticRanking,
  );
  const candidates = (
    await rerankMemoryCandidates(initialCandidates, options, snapshot.fallback)
  ).sort(candidateOrder);
  const limitTokens = options.budgetTokens ?? memoryContextBudget(options.contextWindowTokens);
  const budgeted = withinBudget(candidates, limitTokens);
  const selected = [...budgeted.selected].sort(renderOrder);
  const payload: MemoryContextPayload = {
    text: render(selected),
    query: options.query,
    runId: options.runId,
    turnId: options.turnId,
    records: selected.map(({ record, reasons }) => ({
      text: record.text,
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
      omittedRecords: budgeted.omittedRecords,
    },
    retrieval: {
      scannedRecords: snapshot.records.length,
      alwaysRecords: snapshot.records.filter((record) => record.recall === 'always').length,
      lexicalHits: lexicalHits.length,
      lexicalAccepted: lexical.hits.length,
      semanticHits,
      semanticAccepted: semanticRanking.length,
      exactHits: exact.size,
      filteredLowConfidence: lexical.filteredLowConfidence,
      limitedRankEntries: lexical.limitedCandidates + limitedSemanticCandidates,
      candidateCount: candidates.length,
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

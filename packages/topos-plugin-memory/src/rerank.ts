import type { MemoryRecallCandidate, RecallMemoriesOptions } from './recall.js';

export interface MemoryReranker {
  rerank(
    query: string,
    documents: readonly string[],
    signal?: AbortSignal,
  ): Promise<readonly number[]>;
}

/** 仅调整检索相关性；always 与精确命中的优先级由召回器统一裁决。 */
export async function rerankMemoryCandidates(
  candidates: readonly MemoryRecallCandidate[],
  options: Pick<RecallMemoriesOptions, 'query' | 'reranker' | 'rerankTimeoutMs' | 'signal'>,
  fallback: string[],
): Promise<MemoryRecallCandidate[]> {
  const { query, reranker: provider, signal: runSignal } = options;
  const eligible = candidates
    .filter((candidate) => candidate.record.recall !== 'always')
    .slice(0, 64);
  if (provider === undefined || query.trim() === '' || eligible.length < 2) {
    return [...candidates];
  }
  runSignal?.throwIfAborted();
  const controller = new AbortController();
  const signal =
    runSignal === undefined ? controller.signal : AbortSignal.any([runSignal, controller.signal]);
  const timer = setTimeout(
    () => controller.abort(new Error('rerank-timeout')),
    options.rerankTimeoutMs ?? 3000,
  );
  let onAbort = (): void => {};
  const interrupted = new Promise<never>((_, reject) => {
    onAbort = () => reject(signal.reason);
    signal.addEventListener('abort', onAbort, { once: true });
  });
  try {
    const scores = await Promise.race([
      provider.rerank(
        query,
        eligible.map((candidate) => candidate.record.text),
        signal,
      ),
      interrupted,
    ]);
    if (scores.length !== eligible.length || scores.some((score) => !Number.isFinite(score))) {
      throw new Error('rerank-invalid-scores');
    }
    const ranked = new Map(eligible.map((candidate, index) => [candidate, scores[index]!]));
    return candidates.map((candidate) =>
      ranked.has(candidate)
        ? {
            ...candidate,
            rerankScore: ranked.get(candidate)!,
            reasons: [...candidate.reasons, 'rerank'],
          }
        : candidate,
    );
  } catch (error) {
    runSignal?.throwIfAborted();
    fallback.push(
      error instanceof Error && error.message === 'rerank-timeout'
        ? 'rerank-timeout'
        : 'rerank-failed',
    );
    return [...candidates];
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', onAbort);
  }
}

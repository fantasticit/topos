import type { PluginResolvedModelBinding } from '@topos/plugin-node-api';

export interface MemoryRerankRequest {
  readonly query: string;
  readonly documents: readonly string[];
}

function scoresOf(value: unknown, count: number): readonly number[] {
  const results = (value as { results?: unknown } | null)?.results;
  if (!Array.isArray(results) || results.length !== count) {
    throw new Error('rerank-invalid-response');
  }
  const scores = new Map<number, number>();
  for (const row of results) {
    if (typeof row !== 'object' || row === null) {
      throw new Error('rerank-invalid-response');
    }
    const validIndex = Number.isInteger(row.index) && row.index >= 0 && row.index < count;
    const validScore =
      typeof row.relevance_score === 'number' && Number.isFinite(row.relevance_score);
    if (!validIndex || scores.has(row.index) || !validScore) {
      throw new Error('rerank-invalid-response');
    }
    scores.set(row.index, row.relevance_score);
  }
  return Array.from({ length: count }, (_, index) => scores.get(index)!);
}

/** 协议与凭据只存在 owner 调用闭包里，异常不回显远端正文。 */
export async function requestMemoryRerank(
  { profile, apiKey }: PluginResolvedModelBinding,
  request: MemoryRerankRequest,
  signal?: AbortSignal,
): Promise<readonly number[]> {
  const response = await fetch(`${profile.baseUrl.replace(/\/+$/u, '')}/rerank`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(profile.auth === 'none' ? {} : { Authorization: `Bearer ${apiKey}` }),
    },
    body: JSON.stringify({
      model: profile.remoteModelId,
      ...request,
      top_n: request.documents.length,
      return_documents: false,
    }),
    ...(signal === undefined ? {} : { signal }),
  });
  if (!response.ok) {
    throw new Error(`rerank-http-${String(response.status)}`);
  }
  return scoresOf(await response.json(), request.documents.length);
}

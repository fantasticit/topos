import type { ModelProfile } from '@topos/core';

import type { EmbeddingProvider } from './recall.js';

export interface MemoryModelPortOptions {
  readonly fetchImpl?: typeof fetch | undefined;
  readonly signal?: AbortSignal | undefined;
}

function requestSignal(
  configured: AbortSignal | undefined,
  invocation: AbortSignal | undefined,
): AbortSignal | undefined {
  if (configured === undefined || configured === invocation) {
    return invocation;
  }
  if (invocation === undefined) {
    return configured;
  }
  return AbortSignal.any([configured, invocation]);
}

function headers(apiKey: string): Readonly<Record<string, string>> {
  return { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` };
}

async function responseBody(response: Response, task: string): Promise<string> {
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`${task}端点返回 ${response.status}：${text.slice(0, 200)}`);
  }
  return text;
}

function embeddingsOf(raw: string): readonly (readonly number[])[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (cause) {
    throw new TypeError('embedding 端点没有返回合法 JSON。', { cause });
  }
  const data = (parsed as { data?: unknown }).data;
  if (!Array.isArray(data)) {
    throw new TypeError('embedding 端点回包缺少 data 数组。');
  }
  return data.map((item) => {
    const vector = (item as { embedding?: unknown }).embedding;
    if (!Array.isArray(vector) || vector.some((value) => typeof value !== 'number')) {
      throw new TypeError('embedding 端点回包包含无效向量。');
    }
    return vector as number[];
  });
}

export function createEmbeddingProvider(
  profile: ModelProfile,
  apiKey: string,
  options: MemoryModelPortOptions = {},
): EmbeddingProvider {
  const fetchImpl = options.fetchImpl ?? fetch;
  return {
    id: `${profile.id}\u0000${profile.baseUrl}\u0000${profile.model}`,
    async embed(texts, signal): Promise<readonly (readonly number[])[]> {
      const activeSignal = requestSignal(options.signal, signal);
      const response = await fetchImpl(`${profile.baseUrl}/embeddings`, {
        method: 'POST',
        headers: headers(apiKey),
        body: JSON.stringify({ model: profile.model, input: texts }),
        ...(activeSignal === undefined ? {} : { signal: activeSignal }),
      });
      const embeddings = embeddingsOf(await responseBody(response, 'embedding'));
      if (embeddings.length !== texts.length) {
        throw new TypeError(
          `embedding 端点返回 ${embeddings.length} 个向量，但请求包含 ${texts.length} 段文本。`,
        );
      }
      return embeddings;
    },
  };
}

function completionOf(raw: string): string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (cause) {
    throw new TypeError('记忆整理端点没有返回合法 JSON。', { cause });
  }
  const choices = (parsed as { choices?: unknown }).choices;
  const content = Array.isArray(choices)
    ? (choices[0] as { message?: { content?: unknown } } | undefined)?.message?.content
    : undefined;
  if (typeof content !== 'string' || content.trim() === '') {
    throw new TypeError('记忆整理端点没有返回正文。');
  }
  return content;
}

export function createOrganizerCompletion(
  profile: ModelProfile,
  apiKey: string,
  options: MemoryModelPortOptions = {},
): (prompt: string, signal?: AbortSignal) => Promise<string> {
  const fetchImpl = options.fetchImpl ?? fetch;
  return async (prompt, signal): Promise<string> => {
    const activeSignal = requestSignal(options.signal, signal);
    const response = await fetchImpl(`${profile.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: headers(apiKey),
      body: JSON.stringify({
        model: profile.model,
        messages: [{ role: 'user', content: prompt }],
        temperature: 0,
      }),
      ...(activeSignal === undefined ? {} : { signal: activeSignal }),
    });
    return completionOf(await responseBody(response, '记忆整理'));
  };
}

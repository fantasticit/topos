/**
 * 自定义地址探测失败时，对它的根地址做有限次只读探测，猜它是哪种本机服务或中转（U25 / S12）。
 *
 * 只发 GET，每次 3 秒上限，最多 5 次；任何一步失败都只是「不是它」，不抛出。
 * 识别结果给界面一条可一键采纳的建议地址与线上形状；识别不出返回空对象，界面按 OpenAI 兼容连接。
 * 服务类型名是产品名（LM Studio、Ollama、vLLM、LiteLLM）或线上形状名，不翻译。
 */
import { requiredString, optionalString } from './json-rpc.js';

const STEP_TIMEOUT_MS = 3_000;

export interface EndpointDetection {
  readonly label?: string;
  readonly baseUrl?: string;
  readonly protocol?: 'openai-compatible' | 'anthropic-messages';
}

type Fetch = typeof fetch;

async function getJson(
  doFetch: Fetch,
  url: string,
  headers: Record<string, string> = {},
): Promise<unknown> {
  try {
    const response = await doFetch(url, {
      method: 'GET',
      headers,
      signal: AbortSignal.timeout(STEP_TIMEOUT_MS),
    });
    if (!response.ok) {
      return undefined;
    }
    const text = await response.text();
    try {
      return JSON.parse(text) as unknown;
    } catch {
      return text;
    }
  } catch {
    return undefined;
  }
}

function listOf(value: unknown, key: string): readonly Record<string, unknown>[] | undefined {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  const list = (value as Record<string, unknown>)[key];
  return Array.isArray(list)
    ? list.filter((one): one is Record<string, unknown> => typeof one === 'object' && one !== null)
    : undefined;
}

function originOf(baseUrl: string): string | undefined {
  try {
    const url = new URL(baseUrl.trim());
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.origin : undefined;
  } catch {
    return undefined;
  }
}

function credentialHeaders(apiKey: string | undefined): Record<string, string> {
  return apiKey === undefined || apiKey === ''
    ? {}
    : { authorization: `Bearer ${apiKey}`, 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' };
}

/** `/v1/models` 读得到时再细分：Anthropic 目录、vLLM、LiteLLM，否则是一般的 OpenAI 兼容。 */
async function classifyModels(
  doFetch: Fetch,
  root: string,
  models: readonly Record<string, unknown>[],
): Promise<EndpointDetection> {
  if (models.some((one) => one.type === 'model' && typeof one.display_name === 'string')) {
    return { label: 'Anthropic Messages', baseUrl: root, protocol: 'anthropic-messages' };
  }
  const openai = { baseUrl: `${root}/v1`, protocol: 'openai-compatible' as const };
  if (models.some((one) => one.owned_by === 'vllm')) {
    return { label: 'vLLM', ...openai };
  }
  if ((await getJson(doFetch, `${root}/health/liveliness`)) !== undefined) {
    return { label: 'LiteLLM', ...openai };
  }
  return { label: 'OpenAI 兼容', ...openai };
}

export async function detectEndpoint(
  params: Record<string, unknown>,
  doFetch: Fetch = fetch,
): Promise<EndpointDetection> {
  const root = originOf(requiredString(params, 'baseUrl'));
  if (root === undefined) {
    return {};
  }
  const openai = { baseUrl: `${root}/v1`, protocol: 'openai-compatible' as const };
  if (listOf(await getJson(doFetch, `${root}/api/tags`), 'models') !== undefined) {
    return { label: 'Ollama', ...openai };
  }
  if (listOf(await getJson(doFetch, `${root}/api/v0/models`), 'data') !== undefined) {
    return { label: 'LM Studio', ...openai };
  }
  const models = listOf(
    await getJson(
      doFetch,
      `${root}/v1/models`,
      credentialHeaders(optionalString(params, 'apiKey')?.trim()),
    ),
    'data',
  );
  return models === undefined ? {} : classifyModels(doFetch, root, models);
}

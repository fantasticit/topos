export type A2aFetcher = (input: string, init?: RequestInit) => Promise<Response>;

export interface A2aAgentCard {
  readonly name: string;
  readonly description?: string | undefined;
  readonly endpoint: string;
  readonly streaming: boolean;
}

function recordOf(value: unknown, label: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`${label} 不是对象`);
  }
  return value as Record<string, unknown>;
}

function textOf(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

function endpointOf(raw: Record<string, unknown>): string | undefined {
  if (Array.isArray(raw.supportedInterfaces)) {
    for (const value of raw.supportedInterfaces) {
      const candidate = recordOf(value, 'Agent Card 接口');
      if (textOf(candidate.protocolBinding)?.toUpperCase() === 'JSONRPC') {
        return textOf(candidate.url);
      }
    }
  }
  return textOf(raw.url);
}

export async function probeA2aAgent(
  fetcher: A2aFetcher,
  agentCardUrl: string,
  bearerToken?: string,
): Promise<A2aAgentCard> {
  const response = await fetcher(agentCardUrl, {
    method: 'GET',
    headers: bearerToken === undefined ? {} : { authorization: `Bearer ${bearerToken}` },
    signal: AbortSignal.timeout(8_000),
  });
  if (!response.ok) {
    throw new Error(`Agent Card 请求失败（HTTP ${response.status}）`);
  }
  const raw = recordOf(await response.json(), 'Agent Card');
  const name = textOf(raw.name);
  const endpoint = endpointOf(raw);
  if (name === undefined || endpoint === undefined) {
    throw new Error('Agent Card 缺少名称或 JSON-RPC 接口');
  }
  const capabilities =
    typeof raw.capabilities === 'object' && raw.capabilities !== null
      ? (raw.capabilities as Record<string, unknown>)
      : {};
  return {
    name,
    endpoint,
    streaming: capabilities.streaming === true,
    ...(textOf(raw.description) === undefined ? {} : { description: textOf(raw.description) }),
  };
}

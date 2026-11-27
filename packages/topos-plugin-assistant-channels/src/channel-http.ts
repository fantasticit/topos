import { ConnectorAuthenticationError, DeliveryError } from './outbox.js';

/** 不把凭据所在地址或服务端正文拼进异常；发送结果未知时禁止自动重发。 */
export async function channelJson(
  fetchImpl: typeof fetch,
  url: string,
  body: unknown,
  headers: Record<string, string>,
  signal: AbortSignal,
  sending = false,
): Promise<Record<string, unknown>> {
  signal.throwIfAborted();
  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal,
    });
  } catch {
    if (sending) {
      throw new DeliveryError('uncertain');
    }
    throw new Error('CONNECTOR_NETWORK_UNAVAILABLE');
  }
  signal.throwIfAborted();
  if (response.status === 401 || response.status === 403) {
    throw new ConnectorAuthenticationError();
  }
  if (response.status === 429) {
    throw new DeliveryError('retryable');
  }
  if (!response.ok) {
    throw new DeliveryError(sending ? 'uncertain' : 'failed');
  }
  const raw = await response.text();
  if (raw.length > 4_194_304) {
    throw new Error('CONNECTOR_RESPONSE_TOO_LARGE');
  }
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    throw new Error('CONNECTOR_RESPONSE_INVALID');
  }
}
export function confirmedAuth(
  id: string,
  provider: string,
  credential: Record<string, string>,
  account: string,
) {
  return {
    state: { id, provider, status: 'confirmed' as const, account, expiresAt: Date.now() + 300_000 },
    poll: async (signal: AbortSignal) => {
      signal.throwIfAborted();
      return { status: 'confirmed' as const, credential, account };
    },
    close() {},
  };
}

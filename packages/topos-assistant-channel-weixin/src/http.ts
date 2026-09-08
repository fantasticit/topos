import { randomBytes } from 'node:crypto';
export type Json = Record<string, unknown>;
export const BASE_URL = 'https://ilinkai.weixin.qq.com';
export function trustedBase(raw: string): string {
  const url = new URL(raw);
  if (
    url.protocol !== 'https:' ||
    (url.hostname !== 'ilinkai.weixin.qq.com' && !url.hostname.endsWith('.weixin.qq.com')) ||
    url.username !== '' ||
    url.password !== '' ||
    (url.port !== '' && url.port !== '443')
  ) {
    throw new Error('微信返回的服务地址未通过校验，请重新授权。');
  }
  return url.origin;
}
export function objectOf(value: unknown): Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Json)
    : {};
}
export async function request(
  fetcher: typeof fetch,
  base: string,
  endpoint: string,
  signal: AbortSignal,
  body?: Json,
  token?: string,
): Promise<Json> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    AuthorizationType: 'ilink_bot_token',
    'X-WECHAT-UIN': Buffer.from(String(randomBytes(4).readUInt32BE())).toString('base64'),
  };
  if (token !== undefined) {
    headers.Authorization = `Bearer ${token}`;
  }
  const response = await fetcher(`${trustedBase(base)}/${endpoint}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers,
    signal: AbortSignal.any([signal, AbortSignal.timeout(35_000)]),
    redirect: 'error',
    ...(body === undefined
      ? {}
      : {
          body: JSON.stringify({
            ...body,
            base_info: { channel_version: '1.0.0', bot_agent: 'Topos' },
          }),
        }),
  });
  if (!response.ok) {
    throw new Error('微信服务请求未成功，请稍后重试。');
  }
  return objectOf(await response.json());
}

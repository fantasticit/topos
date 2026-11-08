import type { AuthSession, AuthState, Credential } from '@topos/plugin-assistant-channels';

export const PRODUCTION_URL = 'https://api.inner.welink.huawei.com';
export const UAT_URL = 'https://api.uat.welink.huawei.com';
const QR_PATH = '/assistant-api/nologin/we-crew/im-register';
const QR_LIFETIME = 120_000;

// 保留旧版连接的去重键。发送者名单使用消息中的身份，不使用这个键。
export const WELINK_CONNECTION_ACCOUNT = 'welink-user';

export function recordOf(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

export function nonEmpty(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined;
}

export function environmentOf(credential: Credential): 'uat' | 'prod' {
  return credential.environment === 'uat' ? 'uat' : 'prod';
}

export function baseOf(environment: 'uat' | 'prod'): string {
  return environment === 'uat' ? UAT_URL : PRODUCTION_URL;
}

async function request(
  fetcher: typeof fetch,
  url: string,
  init: RequestInit,
  signal: AbortSignal,
): Promise<Record<string, unknown>> {
  const response = await fetcher(url, {
    ...init,
    signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
    redirect: 'error',
  });
  if (!response.ok) {
    throw new Error('WeLink 授权请求失败。请检查网络后重试。');
  }
  const body = recordOf(await response.json());
  if (body.code !== '200' && body.code !== 200) {
    throw new Error('WeLink 未完成授权。请重新获取二维码。');
  }
  return recordOf(body.data);
}

export async function authorize(
  fetcher: typeof fetch,
  mac: string,
  id: string,
  credential: Credential,
  signal: AbortSignal,
): Promise<AuthSession> {
  const environment = environmentOf(credential);
  const base = baseOf(environment);
  const data = await request(
    fetcher,
    `${base}${QR_PATH}/qrcode`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ channel: 'opencode', mac }),
    },
    signal,
  );
  const code = nonEmpty(data.qrcode);
  const token = nonEmpty(data.accessToken);
  const qr = nonEmpty(data.weUrl) ?? nonEmpty(data.pcUrl);
  if (code === undefined || token === undefined || qr === undefined) {
    throw new Error('WeLink 未返回可用的二维码。请重试。');
  }
  const closed = new AbortController();
  const state: AuthState = {
    id,
    provider: 'welink',
    status: 'waiting',
    qr,
    expiresAt: Date.now() + QR_LIFETIME,
  };
  return {
    state,
    close: () => closed.abort(),
    async poll(pollSignal) {
      if (closed.signal.aborted) {
        return { status: 'cancelled' };
      }
      if (Date.now() >= state.expiresAt) {
        return { status: 'expired' };
      }
      const result = await request(
        fetcher,
        `${base}${QR_PATH}/qrcode-detail/${encodeURIComponent(code)}`,
        { headers: { qrcodeToken: token } },
        AbortSignal.any([signal, pollSignal, closed.signal]),
      );
      return pollResult(result, environment);
    },
  };
}

function pollResult(
  data: Record<string, unknown>,
  environment: 'uat' | 'prod',
): Awaited<ReturnType<AuthSession['poll']>> {
  if (data.expired === true || data.expired === 1) {
    return { status: 'expired' };
  }
  switch (data.status) {
    case 1:
      return { status: 'scanned' };
    case 2: {
      const ak = nonEmpty(data.ak);
      const sk = nonEmpty(data.sk);
      if (ak === undefined || sk === undefined) {
        return { status: 'failed' };
      }
      return {
        status: 'confirmed',
        credential: { ak, sk, environment },
        account: WELINK_CONNECTION_ACCOUNT,
      };
    }
    case 3:
      return { status: 'cancelled' };
    default:
      return { status: 'waiting' };
  }
}

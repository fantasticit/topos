import type { FetchPort } from './graph.js';
export interface OutlookCredential {
  clientId: string;
  tenant: string;
  refreshToken: string;
}
export interface DeviceAuthorization {
  deviceCode: string;
  userCode: string;
  expiresAt: number;
  interval: number;
  clientId: string;
  tenant: string;
}
const SCOPES = 'https://graph.microsoft.com/Calendars.Read offline_access';
export function clientConfig(input: Record<string, unknown>) {
  const clientId = String(input.clientId ?? '').trim();
  const tenant = String(input.tenant || 'common').trim();
  const guid = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i;
  if (
    !guid.test(clientId) ||
    (!guid.test(tenant) && !['common', 'consumers', 'organizations'].includes(tenant))
  ) {
    throw new Error('请填写有效的应用客户端 ID 和租户 ID。');
  }
  return { clientId, tenant };
}
async function post(
  fetcher: FetchPort,
  tenant: string,
  endpoint: string,
  values: Record<string, string>,
  signal: AbortSignal,
) {
  const response = await fetcher(
    `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/${endpoint}`,
    {
      method: 'POST',
      body: new URLSearchParams(values),
      signal,
      redirect: 'error',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    },
  );
  const result = (await response.json()) as Record<string, unknown>;
  if (!response.ok && typeof result.error !== 'string') {
    throw new Error('微软授权服务暂时不可用，请稍后重试。');
  }
  return result;
}
export async function startDevice(
  fetcher: FetchPort,
  input: Record<string, unknown>,
  signal: AbortSignal,
  now: number,
): Promise<DeviceAuthorization> {
  const { clientId, tenant } = clientConfig(input);
  const result = await post(
    fetcher,
    tenant,
    'devicecode',
    { client_id: clientId, scope: SCOPES },
    signal,
  );
  if (
    typeof result.device_code !== 'string' ||
    typeof result.user_code !== 'string' ||
    typeof result.expires_in !== 'number'
  ) {
    throw new Error('无法开始授权。请检查应用注册是否允许公共客户端登录。');
  }
  return {
    clientId,
    tenant,
    deviceCode: result.device_code,
    userCode: result.user_code,
    interval: Math.max(5, Number(result.interval) || 5) * 1000,
    expiresAt: now + result.expires_in * 1000,
  };
}
export async function pollDevice(
  fetcher: FetchPort,
  auth: DeviceAuthorization,
  signal: AbortSignal,
) {
  const result = await post(
    fetcher,
    auth.tenant,
    'token',
    {
      client_id: auth.clientId,
      grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
      device_code: auth.deviceCode,
    },
    signal,
  );
  if (result.error === 'authorization_pending') {
    return undefined;
  }
  if (result.error === 'slow_down') {
    auth.interval += 5000;
    return undefined;
  }
  if (typeof result.refresh_token !== 'string') {
    throw new Error('授权未完成或已过期，请重新连接 Outlook。');
  }
  return { clientId: auth.clientId, tenant: auth.tenant, refreshToken: result.refresh_token };
}
export async function accessToken(
  fetcher: FetchPort,
  credential: OutlookCredential,
  signal: AbortSignal,
) {
  const result = await post(
    fetcher,
    credential.tenant,
    'token',
    {
      client_id: credential.clientId,
      grant_type: 'refresh_token',
      refresh_token: credential.refreshToken,
      scope: SCOPES,
    },
    signal,
  );
  if (typeof result.access_token !== 'string') {
    throw new Error('Outlook 授权已失效，请断开后重新连接。');
  }
  return {
    token: result.access_token,
    credential: {
      ...credential,
      refreshToken:
        typeof result.refresh_token === 'string' ? result.refresh_token : credential.refreshToken,
    },
  };
}

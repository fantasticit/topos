import type { AuthSession } from '@topos/plugin-assistant-channels';

const ENDPOINT = 'https://accounts.feishu.cn/oauth/v1/app/registration';
type Reply = Record<string, unknown>;

/** 飞书插件持有的官方机器人注册设备流程；与业务工具授权相互独立。 */
export async function authorizeFeishu(
  fetcher: typeof fetch,
  id: string,
  signal: AbortSignal,
): Promise<AuthSession> {
  const lifetime = new AbortController();
  const request = async (fields: Record<string, string>, pollSignal = signal): Promise<Reply> => {
    const response = await fetcher(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(fields),
      redirect: 'error',
      signal: AbortSignal.any([signal, pollSignal, lifetime.signal, AbortSignal.timeout(10_000)]),
    });
    const value: unknown = await response.json();
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error('飞书绑定服务返回异常，请重新获取二维码。');
    }
    // 设备流程的待确认与拒绝也可能通过 HTTP 400 返回。
    if (!response.ok && (response.status !== 400 || typeof (value as Reply).error !== 'string')) {
      throw new Error('暂时无法连接飞书绑定服务，请稍后重试。');
    }
    return value as Reply;
  };
  const init = await request({ action: 'init' });
  if (
    !Array.isArray(init.supported_auth_methods) ||
    !init.supported_auth_methods.includes('client_secret')
  ) {
    throw new Error('飞书当前不支持此绑定方式，请稍后重试。');
  }
  const begin = await request({
    action: 'begin',
    archetype: 'PersonalAgent',
    auth_method: 'client_secret',
    request_user_info: 'open_id',
  });
  if (!nonempty(begin.device_code) || !nonempty(begin.verification_uri_complete)) {
    throw new Error('飞书未返回绑定二维码，请重试。');
  }
  const url = new URL(begin.verification_uri_complete);
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.port ||
    !['accounts.feishu.cn', 'open.feishu.cn'].includes(url.hostname)
  ) {
    throw new Error('飞书绑定二维码地址无效，请重新获取。');
  }
  url.searchParams.set('from', 'onboard');
  let interval = seconds(begin.interval, 5);
  const expiresAt = Date.now() + seconds(begin.expires_in ?? begin.expire_in, 600) * 1000;
  let nextPollAt = Date.now() + interval * 1000;
  const deviceCode = begin.device_code;
  return {
    state: { id, provider: 'feishu', status: 'waiting', qr: url.toString(), expiresAt },
    close: () => lifetime.abort(),
    poll: async (pollSignal) => {
      if (lifetime.signal.aborted || signal.aborted || pollSignal.aborted) {
        return { status: 'cancelled' };
      }
      if (Date.now() >= expiresAt) {
        return { status: 'expired' };
      }
      if (Date.now() < nextPollAt) {
        return { status: 'waiting' };
      }
      nextPollAt = Date.now() + interval * 1000;
      const result = await request({ action: 'poll', device_code: deviceCode }, pollSignal);
      if (lifetime.signal.aborted || signal.aborted || pollSignal.aborted) {
        return { status: 'cancelled' };
      }
      if (Date.now() >= expiresAt) {
        return { status: 'expired' };
      }
      if (result.error === 'slow_down') {
        interval += 5;
        nextPollAt = Date.now() + interval * 1000;
      }
      return authorizationResult(result);
    },
  };
}

function authorizationResult(result: Reply): Awaited<ReturnType<AuthSession['poll']>> {
  if (result.error === 'authorization_pending' || result.error === 'slow_down') {
    return { status: 'waiting' };
  }
  if (result.error === 'access_denied') {
    return { status: 'cancelled' };
  }
  if (result.error === 'expired_token') {
    return { status: 'expired' };
  }
  const user = result.user_info as Reply | undefined;
  if (
    result.error !== undefined ||
    !nonempty(result.client_id) ||
    !nonempty(result.client_secret) ||
    !nonempty(user?.open_id) ||
    (user?.tenant_brand !== undefined && user.tenant_brand !== 'feishu')
  ) {
    return { status: 'failed' };
  }
  return {
    status: 'confirmed',
    account: user.open_id,
    credential: { appId: result.client_id, appSecret: result.client_secret },
  };
}
function nonempty(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}
function seconds(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? Math.min(value, 3600)
    : fallback;
}

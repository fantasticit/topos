import type { AuthSession, AuthState } from '@topos/plugin-assistant-channels';
import { BASE_URL, request, trustedBase } from './http.js';

export async function authorize(
  fetcher: typeof fetch,
  id: string,
  signal: AbortSignal,
): Promise<AuthSession> {
  const qr = await request(fetcher, BASE_URL, 'ilink/bot/get_bot_qrcode?bot_type=3', signal, {
    local_token_list: [],
  });
  if (typeof qr.qrcode !== 'string' || typeof qr.qrcode_img_content !== 'string') {
    throw new Error('无法获取微信授权二维码，请重试。');
  }
  let base = BASE_URL;
  let closed = false;
  const expiresAt = Date.now() + 300_000;
  return {
    state: { id, provider: 'weixin', status: 'waiting', qr: qr.qrcode_img_content, expiresAt },
    close: () => {
      closed = true;
    },
    poll: async (pollSignal, code) => {
      if (closed) {
        return { status: 'cancelled' };
      }
      if (Date.now() >= expiresAt) {
        return { status: 'expired' };
      }
      const query = new URLSearchParams({ qrcode: String(qr.qrcode) });
      if (code !== undefined) {
        query.set('verify_code', code);
      }
      const result = await request(
        fetcher,
        base,
        `ilink/bot/get_qrcode_status?${query}`,
        pollSignal,
      );
      if (result.status === 'scaned_but_redirect' && typeof result.redirect_host === 'string') {
        base = trustedBase(`https://${result.redirect_host}`);
        return { status: 'scanned' };
      }
      if (result.status === 'confirmed') {
        if (
          typeof result.bot_token !== 'string' ||
          typeof result.ilink_user_id !== 'string' ||
          typeof result.ilink_bot_id !== 'string'
        ) {
          throw new Error('微信授权返回的信息不完整，请重新授权。');
        }
        return {
          status: 'confirmed',
          account: result.ilink_user_id,
          credential: {
            token: result.bot_token,
            account: result.ilink_user_id,
            botId: result.ilink_bot_id,
            baseUrl: trustedBase(typeof result.baseurl === 'string' ? result.baseurl : base),
          },
        };
      }
      const states: Record<string, AuthState['status']> = {
        wait: 'waiting',
        scaned: 'scanned',
        expired: 'expired',
        need_verifycode: 'verification-required',
        verify_code_blocked: 'failed',
        binded_redirect: 'failed',
      };
      return { status: states[String(result.status)] ?? 'failed' };
    },
  };
}

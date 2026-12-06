import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/** 调用被拒绝的两种原因；界面按它分行累计。 */
export type WebhookRejectReason = 'missing' | 'mismatch';

export type WebhookAuthVerdict =
  { readonly ok: true } | { readonly ok: false; readonly reason: WebhookRejectReason };

/** 32 字节随机数，URL 安全的 base64，调用方可以直接放进请求头。 */
export function newWebhookSecret(): string {
  return randomBytes(32).toString('base64url');
}

/**
 * 常数时间比较。先各自取 SHA-256 再比：`timingSafeEqual` 要求等长，而长度本身不该
 * 从耗时里漏出去。
 */
function sameSecret(a: string | Buffer, b: string | Buffer): boolean {
  const left = createHash('sha256').update(a).digest();
  const right = createHash('sha256').update(b).digest();
  return timingSafeEqual(left, right);
}

function headerOf(value: string | readonly string[] | undefined): string | undefined {
  if (Array.isArray(value)) {
    return value.length === 1 ? value[0] : undefined;
  }
  return typeof value === 'string' ? value : undefined;
}

/**
 * 鉴权：`Authorization: Bearer <密钥>`，或 GitHub 的 `X-Hub-Signature-256: sha256=<hex>`
 * （对原始请求正文做 HMAC-SHA256）。两者都缺即「缺少密钥」；带了但对不上即「密钥不匹配」。
 *
 * 两个头都带时任意一个对上即通过：GitHub 经转发工具时可能额外带一个无关的
 * `Authorization`，以签名为准不该被它挡住。
 */
export function verifyWebhookRequest(input: {
  readonly secret: string;
  readonly headers: Readonly<Record<string, string | readonly string[] | undefined>>;
  readonly body: Buffer;
}): WebhookAuthVerdict {
  const authorization = headerOf(input.headers['authorization']);
  const signature = headerOf(input.headers['x-hub-signature-256']);
  const bearer = /^Bearer\s+(\S+)$/iu.exec(authorization?.trim() ?? '')?.[1];
  if (
    input.headers['authorization'] === undefined &&
    input.headers['x-hub-signature-256'] === undefined
  ) {
    return { ok: false, reason: 'missing' };
  }
  if (bearer !== undefined && sameSecret(bearer, input.secret)) {
    return { ok: true };
  }
  if (signature !== undefined) {
    const expected = `sha256=${createHmac('sha256', input.secret).update(input.body).digest('hex')}`;
    if (sameSecret(signature.trim().toLowerCase(), expected)) {
      return { ok: true };
    }
  }
  return { ok: false, reason: 'mismatch' };
}

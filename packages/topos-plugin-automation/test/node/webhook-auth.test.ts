import { createHmac } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { newWebhookSecret, verifyWebhookRequest } from '@/node/webhook/auth';

const SECRET = 'correct-secret-value';
const BODY = Buffer.from('{"action":"opened"}');
const sign = (secret: string, body: Buffer) =>
  `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;
const verify = (headers: Record<string, string | string[] | undefined>, body = BODY) =>
  verifyWebhookRequest({ secret: SECRET, headers, body });

describe('Webhook 鉴权', () => {
  it('Bearer 携带正确密钥即通过', () => {
    expect(verify({ authorization: `Bearer ${SECRET}` })).toEqual({ ok: true });
  });

  it('Bearer 密钥错误、前缀相同或多一位都判不匹配', () => {
    for (const wrong of ['wrong', SECRET.slice(0, -1), `${SECRET}x`, SECRET.toUpperCase()]) {
      expect(verify({ authorization: `Bearer ${wrong}` })).toEqual({
        ok: false,
        reason: 'mismatch',
      });
    }
  });

  it('两个头都没有判缺少密钥；带了非 Bearer 方案判不匹配', () => {
    expect(verify({})).toEqual({ ok: false, reason: 'missing' });
    expect(verify({ authorization: `Basic ${SECRET}` })).toEqual({ ok: false, reason: 'mismatch' });
  });

  it('GitHub 签名：对原始正文 HMAC-SHA256 对得上即通过', () => {
    expect(verify({ 'x-hub-signature-256': sign(SECRET, BODY) })).toEqual({ ok: true });
  });

  it('GitHub 签名：正文被改、用错密钥签、或直接把密钥当签名都判不匹配', () => {
    const tampered = Buffer.from('{"action":"closed"}');
    expect(verify({ 'x-hub-signature-256': sign(SECRET, BODY) }, tampered)).toEqual({
      ok: false,
      reason: 'mismatch',
    });
    expect(verify({ 'x-hub-signature-256': sign('other', BODY) })).toEqual({
      ok: false,
      reason: 'mismatch',
    });
    expect(verify({ 'x-hub-signature-256': SECRET })).toEqual({ ok: false, reason: 'mismatch' });
  });

  it('签名正确时无关的错误 Authorization 不挡住它', () => {
    expect(
      verify({ authorization: 'Bearer relay-token', 'x-hub-signature-256': sign(SECRET, BODY) }),
    ).toEqual({ ok: true });
  });

  it('同名头重复出现时不取其一，判不匹配', () => {
    expect(verify({ authorization: [`Bearer ${SECRET}`, 'Bearer other'] })).toEqual({
      ok: false,
      reason: 'mismatch',
    });
  });

  it('生成的密钥足够长且每次不同', () => {
    const a = newWebhookSecret();
    const b = newWebhookSecret();
    expect(a).not.toBe(b);
    expect(Buffer.from(a, 'base64url').length).toBe(32);
  });
});

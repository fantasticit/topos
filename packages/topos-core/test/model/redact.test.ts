import { describe, expect, it } from 'vitest';

import { REDACTION_PLACEHOLDER, REDACTION_RULES, redactSecrets } from '@/model/redact';
import { isContextOverflowMessage } from '@/model/overflow';
import { classifyFailure } from '@/model/retry';
import { ModelError } from '@/model/types';

/**
 * 凭证脱敏。
 *
 * **本文件里的每一个 key 都是编的。** 真凭证不进测试、不进 fixture、不进失败信息——
 * 一条为了验证脱敏而泄漏凭证的用例，比没有这条用例更糟。
 *
 * 形态取自一次真端点实测：某兼容端点 401 时把提交上去的 key **掩码后回显**在
 * 文案里（`Your api key: ****xxxx is invalid`）。它是本模块存在的直接原因，
 * 因此下面第一条用例正面构造它。
 */
const FAKE_KEY = 'sk-fake0000111122223333444455556666';

describe('凭证脱敏：实测的那条形态', () => {
  it('端点回显的掩码尾部被抹掉，且留下看得见的痕迹', () => {
    const observed = `Authentication Fails, Your api key: ****${FAKE_KEY.slice(-4)} is invalid`;

    const clean = redactSecrets(observed, { secrets: [FAKE_KEY] });

    expect(clean).not.toContain(FAKE_KEY.slice(-4));
    expect(clean).toContain(REDACTION_PLACEHOLDER);
    // 无声删除会让读日志的人以为端点原本就那么说；剩下的话必须还读得懂。
    expect(clean).toContain('Authentication Fails');
    expect(clean).toContain('is invalid');
  });

  it('脱敏不动任何结构化字段：码、类别、状态一个不改', () => {
    const raw = new ModelError(
      'ENDPOINT_HTTP',
      `Your api key: ****${FAKE_KEY.slice(-4)} is invalid`,
      {
        status: 401,
      },
    );
    const before = classifyFailure(raw);

    const redacted = new ModelError(raw.code, redactSecrets(raw.message, { secrets: [FAKE_KEY] }), {
      status: raw.status,
    });
    const after = classifyFailure(redacted);

    expect(after.category).toBe('auth');
    expect(after.category).toBe(before.category);
    expect(after.error.code).toBe(before.error.code);
    expect(after.error.status).toBe(401);
    expect(after.error.retryable).toBe(before.error.retryable);
  });

  it('全值出现时当然也抹掉——回显的不一定是尾部', () => {
    const clean = redactSecrets(`bad credentials: ${FAKE_KEY}`, { secrets: [FAKE_KEY] });

    expect(clean).not.toContain(FAKE_KEY);
    expect(clean).not.toContain('fake0000');
  });

  it('不给已知凭证也拦得住：掩码形态与厂商前缀都不依赖"我们知道 key 是什么"', () => {
    // 传输层拿得到 key，但**别的层不一定**（错误可能已经转手好几次）。
    const clean = redactSecrets(`Your api key: ****abcd is invalid; token=${FAKE_KEY}`);

    expect(clean).not.toContain('****abcd');
    expect(clean).not.toContain(FAKE_KEY);
  });
});

describe('凭证脱敏：其余形态', () => {
  it.each([
    [
      'Bearer 令牌',
      'authorization: Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig',
      'eyJhbGciOiJIUzI1NiJ9',
    ],
    ['Basic 令牌', 'authorization: Basic dXNlcjpwYXNzd29yZA==', 'dXNlcjpwYXNzd29yZA=='],
    ['键名上下文', 'x-api-key=abcdefghijklmnop rejected', 'abcdefghijklmnop'],
    ['is 分隔', 'client secret is hunter2hunter2', 'hunter2hunter2'],
    [
      'Google 形态',
      'key AIzaSyFAKE0000111122223333444455 rejected',
      'AIzaSyFAKE0000111122223333444455',
    ],
    ['AWS 形态', 'AKIAFAKE000011112222 denied', 'AKIAFAKE000011112222'],
  ])('%s 被抹掉', (_label, text, secret) => {
    const clean = redactSecrets(text);

    expect(clean).not.toContain(secret);
    expect(clean).toContain(REDACTION_PLACEHOLDER);
  });

  it('认证方案名留着：「这里原本是一个 Bearer 令牌」是排障要用的信息', () => {
    const clean = redactSecrets('authorization: Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig');

    expect(clean).toContain('Bearer');
    expect(clean).not.toContain('eyJhbGciOiJIUzI1NiJ9');
  });

  it('太短的"凭证"被忽略：拿两三个字符去全文替换只会把消息剁碎', () => {
    const clean = redactSecrets('the model is not found', { secrets: ['is'] });

    expect(clean).toBe('the model is not found');
  });

  it('幂等：占位符本身不会被再抹一遍，脱两次与脱一次结果相同', () => {
    const once = redactSecrets(`Your api key: ****abcd is invalid`);

    expect(redactSecrets(once)).toBe(once);
  });
});

describe('凭证脱敏：不得破坏分流', () => {
  it('上下文超限的原文一个字都没被动，措辞表照样认得出它', () => {
    // 这段原文是从真端点收下来的（`fixtures/endpoint/anthropic-compat-errors.json`）。
    // 它里面有 `tokens`、有数字、有冒号——每一样都可能被一条写宽了的规则误伤，
    // 而误伤的后果是：一次本可裁剪续跑的运行被判成认不出来的失败。
    const overflow =
      "This model's maximum context length is 1048576 tokens. However, you requested " +
      '1500116 tokens (1500084 in the messages, 32 in the completion). ' +
      'Please reduce the length of the messages or completion.';

    const clean = redactSecrets(overflow, { secrets: ['sk-fake000011112222'] });

    expect(clean).toBe(overflow);
    expect(isContextOverflowMessage(clean)).toBe(true);
    expect(classifyFailure(new ModelError('X', clean, { status: 400 })).category).toBe(
      'context-overflow',
    );
  });

  it('JSON 正文脱敏后仍然可解析——排障的第一步往往就是解析它', () => {
    const body = JSON.stringify({
      error: { message: `Your api key: ****abcd is invalid`, type: 'authentication_error' },
    });

    const parsed = JSON.parse(redactSecrets(body)) as { error: { message: string; type: string } };

    expect(parsed.error.type).toBe('authentication_error');
    expect(parsed.error.message).toContain(REDACTION_PLACEHOLDER);
    expect(parsed.error.message).not.toContain('****abcd');
  });

  it('对象定位符不会被误伤：高熵长串那条规则刻意没加', () => {
    // 本包的定位符就是 64 位 SHA-256，工具输出溢出后的错误里带的正是它。
    // 「任何 24 位以上的高熵串一律脱敏」听起来更保守，实则会把定位符、消息 id、
    // UUID 全抹成占位符，脱到最后错误消息里只剩语气词。
    const locator = 'a'.repeat(32) + '0'.repeat(32);
    const text = `blob ${locator} not found`;

    expect(redactSecrets(text)).toBe(text);
  });

  it('规则表里每条都有名字与替换式——它要能被审阅，不是一团正则', () => {
    expect(REDACTION_RULES.length).toBeGreaterThan(0);
    for (const rule of REDACTION_RULES) {
      expect(rule.name).not.toBe('');
      expect(rule.replacement).toContain(REDACTION_PLACEHOLDER);
      expect(rule.pattern.flags).toContain('g');
    }
  });
});

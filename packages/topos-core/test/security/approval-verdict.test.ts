import { describe, expect, it } from 'vitest';

import {
  ABORTED,
  MISMATCHED,
  NO_CHANNEL,
  SEND_FAILED,
  TIMED_OUT,
  allowedTexts,
  answeredVerdict,
  deniedTexts,
  outcomeOf,
  type Verdict,
} from '@/security/approval-verdict';
import type { PreparedApprovalPolicy } from '@/security/types';

const CONTEXT = {
  approvalId: 'a',
  callId: 'c',
  toolName: 'Write',
  input: {},
  signal: undefined,
};

const FIXED: Readonly<Record<string, Verdict>> = {
  TIMED_OUT,
  SEND_FAILED,
  ABORTED,
  NO_CHANNEL,
  MISMATCHED,
};

const NOT_ALLOWED = ['rejected', 'cancelled', 'unavailable'] as const;

/**
 * 给人的那份不许出现的词（`control/rules/user-facing-copy.md`）：内部机制名（应答方、授权通道、
 * 应答通道、宿主），以及指向界面上不存在的检查项的「诊断」。
 */
const NOT_FOR_USERS = ['应答方', '授权通道', '应答通道', '宿主', '诊断'];

const DENY_SOURCES = ['hard-protection', 'deny-rule', 'no-channel'] as const;
const ALLOW_SOURCES = ['allow-rule', 'task-preapproval', 'mode-policy'] as const;

function allUserTexts(): readonly string[] {
  return [
    ...Object.values(FIXED).map((verdict) => verdict.userText),
    ...(['allowed-once', ...NOT_ALLOWED] as const).flatMap((decision) => [
      answeredVerdict({ type: 'permission', decision }).userText,
      answeredVerdict({ type: 'permission', decision, reason: 'note' }).userText,
    ]),
    ...DENY_SOURCES.map((source) => deniedTexts({ source } as PreparedApprovalPolicy).userText),
    ...ALLOW_SOURCES.map((source) => allowedTexts({ source } as PreparedApprovalPolicy).userText),
  ];
}

describe('security/approval-verdict 给模型与给人的两份文字', () => {
  it.each(Object.keys(FIXED))('%s 的两份文字各自非空且不相同', (name) => {
    const verdict = FIXED[name]!;
    expect(verdict.modelText.length).toBeGreaterThan(0);
    expect(verdict.userText.length).toBeGreaterThan(0);
    expect(verdict.modelText).not.toBe(verdict.userText);
  });

  it.each(NOT_ALLOWED)('应答为 %s 且无附言时，两份文字不相同', (decision) => {
    const verdict = answeredVerdict({ type: 'permission', decision });
    expect(verdict.modelText).not.toBe(verdict.userText);
  });

  it.each(DENY_SOURCES)('策略拒绝（%s）的两份文字不相同', (source) => {
    const texts = deniedTexts({ source } as PreparedApprovalPolicy);
    expect(texts.modelText).not.toBe(texts.userText);
  });

  it('给人的那份不含内部机制名与不存在的检查项', () => {
    const hits = allUserTexts().flatMap((text) =>
      NOT_FOR_USERS.filter((word) => text.includes(word)).map((word) => `${word}: ${text}`),
    );
    expect(hits).toEqual([]);
  });

  it('outcome 上的旧字段 reason 与 modelText 同义', () => {
    const outcome = outcomeOf(CONTEXT, TIMED_OUT, undefined);
    expect(outcome.modelText).toBe(TIMED_OUT.modelText);
    expect(outcome.userText).toBe(TIMED_OUT.userText);
    expect(outcome.reason).toBe(outcome.modelText);
  });
});

import { describe, expect, it } from 'vitest';

import {
  ABORTED,
  MISMATCHED,
  NO_CHANNEL,
  SEND_FAILED,
  TIMED_OUT,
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

  it.each(['hard-protection', 'deny-rule', 'no-channel'] as const)(
    '策略拒绝（%s）的两份文字不相同',
    (source) => {
      const texts = deniedTexts({ source } as PreparedApprovalPolicy);
      expect(texts.modelText).not.toBe(texts.userText);
    },
  );

  it('outcome 上的旧字段 reason 与 modelText 同义', () => {
    const outcome = outcomeOf(CONTEXT, TIMED_OUT, undefined);
    expect(outcome.modelText).toBe(TIMED_OUT.modelText);
    expect(outcome.userText).toBe(TIMED_OUT.userText);
    expect(outcome.reason).toBe(outcome.modelText);
  });
});

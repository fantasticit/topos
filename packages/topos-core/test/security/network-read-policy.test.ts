/**
 * **标准模式下，工具声明为只读的网络取用不逐次询问**（`topos-prompt-hygiene-and-web-access`
 * tasks 5.6），以及网络拒绝规则按主机名匹配。
 *
 * 放行只给「工具声明 `networkAccess: 'read'` + `network` 目标 + 无越界 + 有人值守」这一种形状；
 * 按主机名（含子域名）的拒绝规则先裁；严格模式、无人值守、未声明只读的 `network` 目标与沙箱出网
 * 越界不受影响。
 */
import { describe, expect, it } from 'vitest';

import {
  evaluateApprovalPolicy,
  type ApprovalPolicyInput,
  type ApprovalRule,
} from '@/security/approval-policy';
import { prepareApprovalPolicy } from '@/security/approval-policy-gate';
import type { ApprovalPolicyRuntime, ApprovalSubject } from '@/security/types';

const NETWORK = { kind: 'network', protocol: 'https', host: 'docs.test', port: 443 } as const;

function input(overrides: Partial<ApprovalPolicyInput> = {}): ApprovalPolicyInput {
  return {
    mode: 'standard',
    modeSource: 'user-default',
    effect: 'external',
    target: NETWORK,
    networkAccess: 'read',
    rules: [],
    unattended: false,
    hardBlocked: false,
    taskPreapproved: false,
    ...overrides,
  };
}

function denyRule(
  matcher: ApprovalRule['matcher'],
  effect: ApprovalRule['effect'] = 'deny',
): ApprovalRule {
  return {
    id: 'rule',
    effect,
    scope: 'workspace',
    matcher,
    enabled: true,
    createdAt: '2026-10-15T00:00:00.000Z',
  };
}

describe('标准模式下的只读网络取用', () => {
  it('声明只读、无越界、有人值守：按模式放行', () => {
    expect(evaluateApprovalPolicy(input())).toMatchObject({
      action: 'allow',
      source: 'mode-policy',
    });
  });

  it('无人值守不走这一支：没有预批准就拒', () => {
    expect(evaluateApprovalPolicy(input({ unattended: true }))).toMatchObject({
      action: 'deny',
      source: 'no-channel',
    });
    expect(evaluateApprovalPolicy(input({ unattended: true, taskPreapproved: true })).action).toBe(
      'allow',
    );
  });

  it('未声明只读的 network 目标仍询问', () => {
    expect(evaluateApprovalPolicy(input({ networkAccess: undefined })).action).toBe('prompt');
  });

  it('严格模式、越界出网与外部服务目标仍要询问', () => {
    expect(evaluateApprovalPolicy(input({ mode: 'strict' })).action).toBe('prompt');
    expect(evaluateApprovalPolicy(input({ boundaryRequired: true })).action).toBe('prompt');
    expect(
      evaluateApprovalPolicy(
        input({ target: { kind: 'external-tool', provider: 'fixture', configDigest: 'd' } }),
      ).action,
    ).toBe('prompt');
  });
});

describe('网络拒绝规则按主机名匹配', () => {
  const rule = denyRule({ kind: 'network', protocol: 'https', host: 'Docs.Test.', port: 443 });

  it('同主机换协议、换端口、子域名都命中；别的主机不命中', () => {
    const decide = (target: ApprovalPolicyInput['target']) =>
      evaluateApprovalPolicy(input({ target, rules: [rule] })).action;

    expect(decide({ kind: 'network', protocol: 'http', host: 'docs.test', port: 8080 })).toBe(
      'deny',
    );
    expect(decide({ kind: 'network', protocol: 'https', host: 'a.docs.test', port: 443 })).toBe(
      'deny',
    );
    expect(decide({ kind: 'network', protocol: 'https', host: 'notdocs.test', port: 443 })).toBe(
      'allow',
    );
  });

  it('允许规则仍按精确目标比，不顺带放行子域名', () => {
    const allow = denyRule(NETWORK, 'allow');
    const decision = evaluateApprovalPolicy(
      input({
        mode: 'strict',
        target: { ...NETWORK, host: 'a.docs.test' },
        rules: [allow],
      }),
    );

    expect(decision.action).toBe('prompt');
  });
});

describe('闸门把工具的只读声明交到策略', () => {
  const runtime: ApprovalPolicyRuntime = {
    load: async () => ({ mode: 'standard', modeSource: 'user-default', rules: [] }),
  };
  const subject = (networkAccess: 'read' | undefined): ApprovalSubject => ({
    callId: 'c1',
    toolName: 'fetcher',
    input: {},
    effect: 'external',
    target: NETWORK,
    networkAccess,
  });

  it('声明只读的放行，未声明的询问', async () => {
    const read = await prepareApprovalPolicy(runtime, subject('read'), undefined, 'ap-1', true);
    const plain = await prepareApprovalPolicy(runtime, subject(undefined), undefined, 'ap-2', true);

    expect([read.action, plain.action]).toEqual(['allow', 'prompt']);
  });
});

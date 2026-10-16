/**
 * **标准模式下，工具自己声明的网络读取不逐次询问**（`topos-prompt-hygiene-and-web-access`
 * tasks 5.6）。
 *
 * 守的是三条边：放行只给「工具声明 + `network` 目标 + 无越界」这一种形状；按域名的拒绝规则
 * 照样先裁；严格模式与沙箱出网越界不受影响。
 */
import { describe, expect, it } from 'vitest';

import { evaluateApprovalPolicy, type ApprovalPolicyInput } from '@/security/approval-policy';

const NETWORK = { kind: 'network', protocol: 'https', host: 'docs.test', port: 443 } as const;

function input(overrides: Partial<ApprovalPolicyInput> = {}): ApprovalPolicyInput {
  return {
    mode: 'standard',
    modeSource: 'user-default',
    effect: 'external',
    target: NETWORK,
    rules: [],
    unattended: false,
    hardBlocked: false,
    taskPreapproved: false,
    ...overrides,
  };
}

describe('标准模式下的网络读取', () => {
  it('无越界的 network 目标按模式放行，无人值守时也放行', () => {
    expect(evaluateApprovalPolicy(input())).toMatchObject({
      action: 'allow',
      source: 'mode-policy',
    });
    expect(evaluateApprovalPolicy(input({ unattended: true })).action).toBe('allow');
  });

  it('按域名加的拒绝规则先于模式放行', () => {
    const decision = evaluateApprovalPolicy(
      input({
        rules: [
          {
            id: 'deny-docs',
            effect: 'deny',
            scope: 'workspace',
            matcher: { kind: 'network', protocol: 'https', host: 'DOCS.TEST', port: 443 },
            enabled: true,
            createdAt: '2026-10-15T00:00:00.000Z',
          },
        ],
      }),
    );

    expect(decision).toMatchObject({
      action: 'deny',
      source: 'deny-rule',
      matchedRuleId: 'deny-docs',
    });
  });

  it('严格模式、越界出网与外部服务目标仍要询问', () => {
    expect(evaluateApprovalPolicy(input({ mode: 'strict' })).action).toBe('prompt');
    expect(evaluateApprovalPolicy(input({ boundaryRequired: true })).action).toBe('prompt');
    expect(
      evaluateApprovalPolicy(
        input({
          target: { kind: 'external-tool', provider: 'fixture', configDigest: 'd' },
        }),
      ).action,
    ).toBe('prompt');
  });
});

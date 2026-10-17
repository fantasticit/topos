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

/**
 * **无人值守时，预批准带 `networkAccess: 'read'` 的运行按同一条判据放行**
 * （openspec「按任务放开只读网络取用」design §1.3）。判据只看工具自报与目标形状，来源记
 * `task-preapproval`——让审计读得出这一次是任务配置放的行，而不是模式本身。
 */
describe('无人值守时按预批准放行只读网络取用', () => {
  const unattended = (overrides: Partial<ApprovalPolicyInput> = {}) =>
    evaluateApprovalPolicy(input({ unattended: true, unattendedNetworkRead: true, ...overrides }));

  it('标准模式、预批准 read、声明只读、network 目标、无越界：放行，来源 task-preapproval', () => {
    expect(unattended()).toMatchObject({ action: 'allow', source: 'task-preapproval' });
  });

  it('预批准 none：no-channel 拒', () => {
    expect(unattended({ unattendedNetworkRead: false })).toMatchObject({
      action: 'deny',
      source: 'no-channel',
    });
  });

  it('工具未声明只读：no-channel 拒', () => {
    expect(unattended({ networkAccess: undefined })).toMatchObject({
      action: 'deny',
      source: 'no-channel',
    });
  });

  it('带越界的出网（沙箱报的 network.egress）：no-channel 拒', () => {
    expect(unattended({ boundaryRequired: true })).toMatchObject({
      action: 'deny',
      source: 'no-channel',
    });
  });

  it('按主机名的拒绝规则（含子域名）排在最前', () => {
    const rule = denyRule({ kind: 'network', protocol: 'https', host: 'test', port: 443 });

    expect(unattended({ rules: [rule] })).toMatchObject({ action: 'deny', source: 'deny-rule' });
  });

  it('严格模式不受影响：no-channel 拒', () => {
    expect(unattended({ mode: 'strict' })).toMatchObject({ action: 'deny', source: 'no-channel' });
  });

  it('有人值守与今天相同：来源 mode-policy，不因预批准改记 task-preapproval', () => {
    expect(
      evaluateApprovalPolicy(input({ unattended: false, unattendedNetworkRead: true })),
    ).toMatchObject({ action: 'allow', source: 'mode-policy' });
  });

  it('其它外部副作用不跟着放宽：非 network 目标照旧 no-channel', () => {
    expect(
      unattended({ target: { kind: 'external-tool', provider: 'fixture', configDigest: 'd' } }),
    ).toMatchObject({ action: 'deny', source: 'no-channel' });
  });
});

describe('prepareApprovalPolicy 把预批准那一格交到策略', () => {
  const runtime: ApprovalPolicyRuntime = {
    load: async () => ({ mode: 'standard', modeSource: 'user-default', rules: [] }),
  };
  const subject: ApprovalSubject = {
    callId: 'c1',
    toolName: 'fetcher',
    input: {},
    effect: 'external',
    target: NETWORK,
    networkAccess: 'read',
  };

  it('无人值守：交 true 放行、交 false 拒', async () => {
    const on = await prepareApprovalPolicy(runtime, subject, undefined, 'ap-1', false, true);
    const off = await prepareApprovalPolicy(runtime, subject, undefined, 'ap-2', false, false);

    expect([on.action, on.source]).toEqual(['allow', 'task-preapproval']);
    expect([off.action, off.source]).toEqual(['deny', 'no-channel']);
  });
});

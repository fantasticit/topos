import { expect, it } from 'vitest';
import { createApprovalGate } from '@/security/approval';
import { approvalCommandDigest } from '@/security/approval-policy-gate';
import type { ApprovalSubject } from '@/security/types';
import { evaluateApprovalPolicy } from '@/security/approval-policy';

const command = 'Get-ChildItem | Where-Object { $_.Name -match "src" }';
const subject: ApprovalSubject = {
  callId: 'full-access',
  toolName: 'PowerShell',
  input: { command },
  effect: 'process',
  sandboxMode: 'danger-full-access',
  target: {
    kind: 'command',
    shell: 'powershell',
    cwd: 'D:/project',
    sandboxMode: 'danger-full-access',
    commandHash: approvalCommandDigest(command),
  },
};

it.each(['standard', 'strict'] as const)(
  '完全访问覆盖 %s 的人工询问，仍记录请求和执行前裁决',
  async (mode) => {
    let prompts = 0;
    const audited: string[] = [];
    const gate = createApprovalGate({
      policy: {
        load: async () => ({ mode, modeSource: 'user-default', rules: [] }),
        audit: {
          requested: async () => {
            audited.push('requested');
            return 'audit';
          },
          resolved: async (outcome) => {
            audited.push(outcome.decision);
          },
        },
      },
      permission: async () => {
        prompts += 1;
        return { type: 'permission', decision: 'cancelled' };
      },
    });
    expect(await gate.authorize(subject)).toMatchObject({
      decision: 'allowed-once',
      decisionSource: 'mode-policy',
    });
    expect(prompts).toBe(0);
    expect(audited).toEqual(['requested', 'allowed-once']);
  },
);

it.each(['write', 'destructive', 'external', 'unknown'] as const)(
  '完全访问的 %s 操作没有人工通道也可自动执行',
  async (effect) => {
    const gate = createApprovalGate({
      policy: {
        load: async () => ({
          mode: 'strict',
          modeSource: 'user-default',
          rules: [],
          unattended: true,
        }),
      },
    });
    const outcome = await gate.authorize({
      callId: effect,
      toolName: 'Operation',
      input: {},
      effect,
      sandboxMode: 'danger-full-access',
      requiresApproval: true,
    });
    expect(outcome).toMatchObject({ decision: 'allowed-once', decisionSource: 'mode-policy' });
  },
);

it('完全访问下显式拒绝与强制保护直接阻止，切回受限模式恢复审批', () => {
  const target = { kind: 'path', root: 'D:/protected', access: 'write' } as const;
  const input = {
    mode: 'strict',
    modeSource: 'user-default',
    effect: 'write',
    target,
    sandboxMode: 'danger-full-access',
    unattended: false,
    hardBlocked: false,
    taskPreapproved: false,
    rules: [
      {
        id: 'deny',
        enabled: true,
        effect: 'deny',
        scope: 'workspace',
        matcher: target,
        createdAt: '2026-09-09T00:00:00Z',
      },
    ],
  } as const;
  expect(evaluateApprovalPolicy(input)).toMatchObject({ action: 'deny', source: 'deny-rule' });
  expect(evaluateApprovalPolicy({ ...input, hardBlocked: true })).toMatchObject({
    action: 'deny',
    source: 'hard-protection',
  });
  expect(
    evaluateApprovalPolicy({ ...input, rules: [], sandboxMode: 'workspace-write' }).action,
  ).toBe('prompt');
});

it('完全访问仍在执行前审计失败时阻止调用，不转成人工审批', async () => {
  let prompts = 0;
  const gate = createApprovalGate({
    policy: {
      load: async () => ({ mode: 'standard', modeSource: 'user-default', rules: [] }),
      audit: {
        requested: async () => {
          throw new Error('审计不可用');
        },
        resolved: async () => {},
      },
    },
    permission: async () => {
      prompts += 1;
      return { type: 'permission', decision: 'allowed-once' };
    },
  });
  expect(await gate.authorize(subject)).toMatchObject({
    decision: 'rejected',
    decisionSource: 'audit-failure',
  });
  expect(prompts).toBe(0);
});

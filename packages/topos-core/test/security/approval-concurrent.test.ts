import { expect, it } from 'vitest';
import { createApprovalGate } from '@/security/approval';
import { approvalCommandDigest } from '@/security/approval-policy-gate';
import type { ApprovalRule } from '@/security/approval-policy';
import type { ApprovalSubject, PermissionAnswer } from '@/security/types';

function subject(command: string): ApprovalSubject {
  return {
    callId: command,
    toolName: 'PowerShell',
    input: { command },
    effect: 'process',
    target: {
      kind: 'command',
      shell: 'powershell',
      cwd: 'C:/project',
      sandboxMode: 'danger-full-access',
      commandHash: approvalCommandDigest(command),
    },
  };
}

it('并发命令等待首条通配授权发布后重新裁决，只询问一次', async () => {
  const rules: ApprovalRule[] = [];
  const asked: string[] = [];
  const gate = createApprovalGate({
    policy: {
      load: async () => ({ mode: 'standard', modeSource: 'user-default', rules: [...rules] }),
      prepareSelection: async (candidate) => ({
        ruleId: 'shared',
        publish: async () => {
          rules.push({
            id: 'shared',
            scope: 'workspace',
            effect: 'allow',
            enabled: true,
            createdAt: '2026-09-09T00:00:00Z',
            matcher: candidate.matcher!,
          });
        },
      }),
    },
    permission: async (request) => {
      asked.push(request.command!);
      return {
        type: 'permission',
        decision: 'allowed-once',
        candidateId: request.candidates!.find(
          (item) =>
            item.scope === 'workspace' &&
            item.action === 'allow' &&
            item.matcher?.kind === 'command-pattern',
        )!.id,
      };
    },
  });
  const outcomes = await Promise.all(
    ['Get-Content a', 'Get-Content b', 'Get-Content c'].map((command) =>
      gate.authorize(subject(command)),
    ),
  );
  expect(asked).toEqual(['Get-Content a']);
  expect(outcomes.map((outcome) => outcome.decisionSource)).toEqual([
    'user',
    'allow-rule',
    'allow-rule',
  ]);
  expect(outcomes.every((outcome) => outcome.decision === 'allowed-once')).toBe(true);
});

it.each(['allowed-once', 'rejected', 'cancelled'] as const)(
  '单次 %s 不授权下一条排队命令',
  async (decision) => {
    const asked: string[] = [];
    const gate = createApprovalGate({
      policy: { load: async () => ({ mode: 'standard', modeSource: 'user-default', rules: [] }) },
      permission: async (request) => {
        asked.push(request.command!);
        return { type: 'permission', decision };
      },
    });
    const outcomes = await Promise.all(
      ['Get-Content a', 'Get-Content b'].map((command) => gate.authorize(subject(command))),
    );
    expect(asked).toEqual(['Get-Content a', 'Get-Content b']);
    expect(outcomes.map((outcome) => outcome.decision)).toEqual([decision, decision]);
  },
);

it('正在等待人工回答不阻塞自动允许，取消后排队命令不再发起询问', async () => {
  const controller = new AbortController();
  let entered!: () => void;
  const waiting = new Promise<void>((resolve) => {
    entered = resolve;
  });
  let answer!: (value: PermissionAnswer) => void;
  const response = new Promise<PermissionAnswer>((resolve) => {
    answer = resolve;
  });
  const asked: string[] = [];
  const gate = createApprovalGate({
    signal: controller.signal,
    policy: { load: async () => ({ mode: 'standard', modeSource: 'user-default', rules: [] }) },
    permission: async (request) => {
      asked.push(request.command!);
      entered();
      return response;
    },
  });
  const first = gate.authorize(subject('Get-Content a'));
  const second = gate.authorize(subject('Get-Content b'));
  await waiting;
  const read = await gate.authorize({
    callId: 'read',
    toolName: 'Read',
    input: {},
    effect: 'read',
  });
  expect(read.decision).toBe('allowed-once');
  controller.abort();
  answer({ type: 'permission', decision: 'allowed-once' });
  expect((await Promise.all([first, second])).map((outcome) => outcome.cause)).toEqual([
    'aborted',
    'aborted',
  ]);
  expect(asked).toEqual(['Get-Content a']);
});

it.each(['published', 'failed'] as const)(
  '拒绝规则发布状态为 %s 时重新裁决后续请求',
  async (state) => {
    const rules: ApprovalRule[] = [];
    const asked: string[] = [];
    const gate = createApprovalGate({
      policy: {
        load: async () => ({ mode: 'standard', modeSource: 'user-default', rules: [...rules] }),
        prepareSelection: async (candidate) => ({
          ruleId: 'deny',
          publish: async () => {
            if (state === 'failed') {
              throw new Error('规则发布失败');
            }
            rules.push({
              id: 'deny',
              scope: 'workspace',
              effect: 'deny',
              enabled: true,
              createdAt: '2026-09-09T00:00:00Z',
              matcher: candidate.matcher!,
            });
          },
        }),
      },
      permission: async (request) => {
        asked.push(request.command!);
        return {
          type: 'permission',
          decision: 'rejected',
          candidateId: request.candidates!.find(
            (item) =>
              item.scope === 'workspace' &&
              item.action === 'deny' &&
              item.matcher?.kind === 'command-pattern',
          )!.id,
        };
      },
    });
    const outcomes = await Promise.all(
      ['Get-Content a', 'Get-Content b'].map((command) => gate.authorize(subject(command))),
    );
    expect(asked).toHaveLength(state === 'published' ? 1 : 2);
    expect(outcomes.every((outcome) => outcome.decision === 'rejected')).toBe(true);
    expect(outcomes[1]).toMatchObject(
      state === 'published' ? { decisionSource: 'deny-rule' } : { cause: 'persistence-failed' },
    );
  },
);

import { describe, expect, it } from 'vitest';

import { createApprovalGate } from '@/security/approval.js';
import { approvalCommandDigest } from '@/security/approval-policy-gate.js';
import { approvalSelectionOf } from '@/security/approval-policy-gate.js';
import type { ApprovalSubject } from '@/security/types.js';
import type { BoundaryViolation } from '@/protocol/requests.js';

const command = 'printf "first"\nprintf "second"';
const subject: ApprovalSubject = {
  callId: 'shell-1',
  toolName: 'Bash',
  input: { command },
  effect: 'process',
  target: {
    kind: 'command',
    shell: 'bash',
    cwd: '/ws',
    sandboxMode: 'danger-full-access',
    commandHash: approvalCommandDigest(command),
  },
};

describe('策略派生原因与任务预批准', () => {
  it('命令原文与声明指纹不一致时，不命中通配允许也不生成通配候选', async () => {
    const candidates: unknown[] = [];
    const gate = createApprovalGate({
      policy: {
        load: async () => ({
          mode: 'standard',
          modeSource: 'user-default',
          rules: [
            {
              id: 'pattern',
              scope: 'workspace',
              effect: 'allow',
              enabled: true,
              createdAt: '2026-09-05T00:00:00Z',
              matcher: {
                kind: 'command-pattern',
                shell: 'bash',
                cwd: '/ws',
                sandboxMode: 'danger-full-access',
                patterns: ['printf *'],
              },
            },
          ],
        }),
        prepareSelection: async () => ({ ruleId: 'pattern', publish: async () => {} }),
      },
      permission: async (request) => {
        candidates.push(
          ...(request.candidates ?? []).filter(
            (candidate) => candidate.matcher?.kind === 'command-pattern',
          ),
        );
        return { type: 'permission', decision: 'cancelled' };
      },
    });
    const outcome = await gate.authorize({ ...subject, input: { command: 'printf changed' } });
    expect(outcome.decision).toBe('cancelled');
    expect(candidates).toEqual([]);
  });
  it('旧工作区应答不选择更宽的通配候选', () => {
    const request = {
      type: 'permission',
      violation: { kind: 'tool.side-effect', tool: 'Bash', effect: 'process' },
      candidates: [
        {
          id: 'pattern',
          action: 'allow',
          scope: 'workspace',
          matcher: {
            kind: 'command-pattern',
            shell: 'bash',
            cwd: '/ws',
            sandboxMode: 'danger-full-access',
            patterns: ['printf *'],
          },
        },
        { id: 'exact', action: 'allow', scope: 'workspace', matcher: subject.target! },
      ],
    } as const;
    const answer = {
      type: 'permission',
      decision: 'allowed-once',
      approvalScope: 'workspace',
    } as const;
    expect(approvalSelectionOf(request, answer).candidate?.id).toBe('exact');
    expect(
      approvalSelectionOf({ ...request, candidates: [request.candidates[0]] }, answer).invalid,
    ).toBe(true);
  });
  it('旧客户端请求工作区授权但没有该候选时，不静默退成单次允许', () => {
    expect(
      approvalSelectionOf(
        {
          type: 'permission',
          violation: { kind: 'tool.side-effect', tool: 'Write', effect: 'write' },
          candidates: [{ id: 'once', action: 'allow', scope: 'call' }],
        },
        { type: 'permission', decision: 'allowed-once', approvalScope: 'workspace' },
      ),
    ).toMatchObject({ invalid: true });
  });
  it.each([
    { kind: 'delete.bulk', paths: ['/ws/output'], count: 2 },
    { kind: 'path.outside', path: '/runtime/config.json', workspaceRoot: '/ws', access: 'write' },
  ] satisfies BoundaryViolation[])(
    '命令不能以长期精确规则覆盖独立边界 $kind，即使高级开关开启',
    async (violation) => {
      const seen: string[] = [];
      const gate = createApprovalGate({
        guard: () => violation,
        policy: {
          load: async () => ({
            mode: 'standard',
            modeSource: 'user-default',
            allowHighRiskPersistentGrants: true,
            rules: [
              {
                id: 'old-command',
                scope: 'workspace',
                effect: 'allow',
                enabled: true,
                matcher: subject.target!,
                createdAt: '2026-09-01T00:00:00Z',
              },
            ],
          }),
        },
        permission: async (request) => {
          seen.push(
            ...(request.candidates ?? [])
              .filter((candidate) => candidate.action === 'allow')
              .map((candidate) => candidate.scope),
          );
          return { type: 'permission', decision: 'cancelled' };
        },
      });
      expect((await gate.authorize(subject)).decision).toBe('cancelled');
      expect(seen).toEqual(['call']);
    },
  );
  it('命令触发其他敏感原因时仍保留完整命令原文，不能丢失原有风险原因', async () => {
    const requests: unknown[] = [];
    const gate = createApprovalGate({
      guard: () => ({ kind: 'delete.bulk', paths: ['/ws/output'], count: 2 }),
      policy: { load: async () => ({ mode: 'standard', modeSource: 'user-default', rules: [] }) },
      permission: async (request) => {
        requests.push(request);
        return { type: 'permission', decision: 'cancelled' };
      },
    });
    await gate.authorize(subject);
    expect(requests).toEqual([
      expect.objectContaining({
        command,
        violation: expect.objectContaining({ kind: 'delete.bulk' }),
      }),
    ]);
  });
  it('不可保存的任务和长期候选不发送给客户端，伪造候选编号也不能放行', async () => {
    const scopes: string[] = [];
    const gate = createApprovalGate({
      policy: {
        load: async () => ({ mode: 'strict', modeSource: 'user-default', rules: [] }),
        validateSelection: async () => {
          throw new TypeError('目标受保护');
        },
      },
      permission: async (request) => {
        scopes.push(...(request.candidates ?? []).map((candidate) => candidate.scope));
        return {
          type: 'permission',
          decision: 'allowed-once',
          candidateId: 'approval-1:allow:workspace',
        };
      },
    });
    expect((await gate.authorize(subject)).decision).toBe('rejected');
    expect(scopes).toEqual(['call', 'call']);
  });
  it('审批请求和冻结入参使用同一完整命令，不以指纹代替命令原文', async () => {
    const gate = createApprovalGate({
      policy: { load: async () => ({ mode: 'standard', modeSource: 'user-default', rules: [] }) },
      permission: async (request) => {
        expect(request.violation).toMatchObject({ kind: 'command.exact', command, cwd: '/ws' });
        return { type: 'permission', decision: 'cancelled' };
      },
    });
    expect((await gate.authorize(subject)).decision).toBe('cancelled');
  });

  it.each(['standard', 'strict'] as const)(
    '%s 的后台任务预批准可以匹配派生的精确命令原因',
    async (mode) => {
      const gate = createApprovalGate({
        policy: {
          load: async () => ({ mode, modeSource: 'user-default', rules: [], unattended: true }),
          isTaskPreapproved: (violation) => violation?.kind === 'command.exact',
        },
      });
      const outcome = await gate.authorize(subject);
      expect(outcome.decision).toBe('allowed-once');
      expect(outcome.decisionSource).toBe('task-preapproval');
      expect(outcome.violation).toMatchObject({ kind: 'command.exact', command });
    },
  );

  it('后台无授权依据仍不执行，明确区分无通道与用户拒绝', async () => {
    const gate = createApprovalGate({
      policy: { load: async () => ({ mode: 'standard', modeSource: 'user-default', rules: [] }) },
    });
    expect(await gate.authorize(subject)).toMatchObject({
      decision: 'unavailable',
      cause: 'no-channel',
    });
  });

  it('候选持久化失败有独立结论，不能伪装通道故障或降级允许一次', async () => {
    const gate = createApprovalGate({
      policy: {
        load: async () => ({ mode: 'strict', modeSource: 'user-default', rules: [] }),
        prepareSelection: async () => {
          throw new Error('磁盘已满');
        },
      },
      permission: async (request) => ({
        type: 'permission',
        decision: 'allowed-once',
        candidateId:
          request.candidates?.find((candidate) => candidate.scope === 'workspace')?.id ?? 'missing',
      }),
    });
    expect(await gate.authorize(subject)).toMatchObject({
      decision: 'rejected',
      cause: 'persistence-failed',
    });
  });
});

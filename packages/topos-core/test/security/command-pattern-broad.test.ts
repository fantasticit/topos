import { expect, it } from 'vitest';
import { suggestCommandPatterns } from '@/security/command-pattern';
import { createApprovalGate } from '@/security/approval';
import { approvalCommandDigest } from '@/security/approval-policy-gate';
import type { ApprovalRule } from '@/security/approval-policy';

it.each(['cd ~', 'cd ~/repo', 'cd -Path C:/x', 'Set-Location -Path C:/x', 'cd -', 'cd'])(
  '常用 PowerShell 目录写法能生成复合命令候选：%s',
  (location) => {
    expect(suggestCommandPatterns(`${location}; Get-ChildItem`, 'powershell')).toEqual([
      `${location.split(' ')[0]} *`,
      'Get-ChildItem *',
    ]);
  },
);

it('通配候选按命令名覆盖不同目录、包、脚本和子命令', () => {
  expect(
    suggestCommandPatterns(
      'cd D:/project; git -C D:/project status; pnpm --filter core run test; git diff',
      'powershell',
    ),
  ).toEqual(['cd *', 'git *', 'pnpm *']);
  expect(suggestCommandPatterns('git -c core.pager=cat status; pnpm run build', 'bash')).toEqual([
    'git *',
    'pnpm *',
  ]);
});

it('批准生成的广泛规则后，子命令与目录改变自动命中，拒绝规则仍优先', async () => {
  const environment = {
    shell: 'powershell',
    cwd: 'D:/project',
    sandboxMode: 'danger-full-access',
  } as const;
  const rules: ApprovalRule[] = [];
  let prompts = 0;
  const gate = createApprovalGate({
    policy: {
      load: async () => ({ mode: 'standard', modeSource: 'user-default', rules: [...rules] }),
      prepareSelection: async (candidate) => ({
        ruleId: 'broad',
        publish: async () => {
          rules.push({
            id: 'broad',
            effect: 'allow',
            enabled: true,
            scope: 'workspace',
            createdAt: '2026-09-09T00:00:00Z',
            matcher: candidate.matcher!,
          });
        },
      }),
    },
    permission: async (request) => {
      prompts += 1;
      return {
        type: 'permission',
        decision: 'allowed-once',
        candidateId: request.candidates!.find(
          (candidate) =>
            candidate.action === 'allow' &&
            candidate.scope === 'workspace' &&
            candidate.matcher?.kind === 'command-pattern',
        )!.id,
      };
    },
  });
  const authorize = (command: string) =>
    gate.authorize({
      callId: command,
      toolName: 'PowerShell',
      input: { command },
      effect: 'process',
      target: { kind: 'command', ...environment, commandHash: approvalCommandDigest(command) },
    });
  await authorize('cd D:/project; git status; pnpm run test');
  expect(
    (await authorize('cd D:/other; git -C D:/other diff; pnpm --filter ui run build'))
      .decisionSource,
  ).toBe('allow-rule');
  expect(prompts).toBe(1);
  rules.push({
    id: 'deny-push',
    effect: 'deny',
    enabled: true,
    scope: 'workspace',
    createdAt: '2026-09-09T00:00:00Z',
    matcher: { kind: 'command-pattern', ...environment, patterns: ['git push *'] },
  });
  expect((await authorize('git push')).decisionSource).toBe('deny-rule');
  expect(prompts).toBe(1);
});

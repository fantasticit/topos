import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { openSessionContext, type ApprovalSubject } from '@topos/core';
import { createApprovalGate } from '@topos/core/extension';
import { openWorkspace, withHost } from '@/../test/support.js';

function subject(command: string, cwd: string): ApprovalSubject {
  return {
    callId: command,
    toolName: 'PowerShell',
    input: { command },
    effect: 'process',
    target: {
      kind: 'command',
      shell: 'powershell',
      cwd,
      sandboxMode: 'danger-full-access',
      commandHash: createHash('sha256').update(command).digest('hex'),
    },
  };
}

describe('命令通配规则在宿主中的完整接线', () => {
  it.each(['session', 'workspace'] as const)(
    '%s 授权重开策略后参数变化不再询问，后台继承且保留审计',
    async (scope) => {
      await withHost(async (host) => {
        await openWorkspace(host, 'patterns');
        const workspace = await host.workspaceOf('patterns');
        const session = openSessionContext(workspace, { sessionId: 'pattern-task' });
        const first = await createApprovalGate({
          policy: host.security.policyFor({
            workspaceId: 'patterns',
            session: session.log,
            unattended: false,
          }),
          permission: async (request) => {
            const candidate = request.candidates?.find(
              (entry) =>
                entry.action === 'allow' &&
                entry.scope === scope &&
                entry.matcher?.kind === 'command-pattern',
            );
            expect(candidate?.matcher).toMatchObject({
              patterns: ['Get-Content *', 'Select-Object *'],
            });
            return { type: 'permission', decision: 'allowed-once', candidateId: candidate!.id };
          },
        }).authorize(subject('Get-Content a | Select-Object Name', workspace.scope.root));
        expect(first.decision).toBe('allowed-once');
        const reopened = openSessionContext(workspace, {
          sessionId: scope === 'workspace' ? 'other-task' : 'pattern-task',
        });
        const policy = host.security.policyFor({
          workspaceId: 'patterns',
          session: reopened.log,
          unattended: true,
        });
        const gate = createApprovalGate({ policy });
        const next = await gate.authorize(
          subject('get-content b -Encoding UTF8 | Select-Object Length', workspace.scope.root),
        );
        expect(next).toMatchObject({
          decision: 'allowed-once',
          decisionSource: 'allow-rule',
          matchedRuleIds: [first.matchedRuleId],
        });
        expect(
          (await gate.authorize(subject('Get-Content a; Remove-Item b', workspace.scope.root)))
            .decision,
        ).toBe('unavailable');
        expect((await host.security.audit.query()).items).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              decisionSource: 'allow-rule',
              matchedRuleIds: [first.matchedRuleId],
            }),
          ]),
        );
        expect((await reopened.log.records()).map((record) => record.value)).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              type: 'approval.resolved',
              source: 'allow-rule',
              matchedRuleIds: [first.matchedRuleId],
            }),
          ]),
        );
      });
    },
  );
  it('长期拒绝后不再询问，返回明确拒绝并在自主模式仍生效', async () => {
    await withHost(async (host) => {
      await openWorkspace(host, 'denied-pattern');
      const workspace = await host.workspaceOf('denied-pattern');
      const session = openSessionContext(workspace, { sessionId: 'denied' });
      let asked = 0;
      const policy = host.security.policyFor({
        workspaceId: 'denied-pattern',
        session: session.log,
        unattended: false,
      });
      const gate = createApprovalGate({
        policy,
        permission: async (request) => {
          asked += 1;
          const candidate = request.candidates?.find(
            (entry) => entry.action === 'deny' && entry.matcher?.kind === 'command-pattern',
          );
          return { type: 'permission', decision: 'rejected', candidateId: candidate!.id };
        },
      });
      await gate.authorize(subject('Remove-Item a', workspace.scope.root));
      await host.security.writeSettings(undefined, 'user', { mode: 'autonomous' });
      const outcome = await gate.authorize(
        subject('Get-Content a; Remove-Item b', workspace.scope.root),
      );
      expect(outcome).toMatchObject({ decision: 'rejected', decisionSource: 'deny-rule' });
      expect(outcome.reason.length).toBeGreaterThan(0);
      expect(asked).toBe(1);
    });
  });
});

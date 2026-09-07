import path from 'node:path';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  openSessionContext,
  parseUnattendedPreapproval,
  type PermissionRequest,
} from '@topos/core';
import { createApprovalGate } from '@topos/core/extension';
import { openWorkspace, withHost } from '@/../test/support.js';

describe('宿主审批策略接线', () => {
  it('工作区精确命令批准持久恢复，相同调用与无人值守不重问，变更命令或目录仍需审批', async () => {
    await withHost(async (host) => {
      await openWorkspace(host, 'workspace-a');
      const workspace = await host.workspaceOf('workspace-a');
      const session = openSessionContext(workspace, { sessionId: 'exact-command' });
      let asked = 0;
      const target = {
        kind: 'command',
        shell: 'powershell',
        cwd: workspace.scope.root,
        sandboxMode: 'danger-full-access',
        commandHash: createHash('sha256').update('Get-Content README.md').digest('hex'),
      } as const;
      const subject = {
        callId: 'first',
        toolName: 'PowerShell',
        input: { command: 'Get-Content README.md' },
        effect: 'process',
        target,
      } as const;
      const gateFor = (unattended = false) =>
        createApprovalGate({
          policy: host.security.policyFor({
            workspaceId: 'workspace-a',
            session: session.log,
            unattended,
          }),
          permission: async (request) => {
            asked += 1;
            const candidate = request.candidates?.find(
              (entry) => entry.scope === 'workspace' && entry.action === 'allow',
            );
            return asked === 1 && candidate !== undefined
              ? {
                  type: 'permission' as const,
                  decision: 'allowed-once' as const,
                  candidateId: candidate.id,
                }
              : { type: 'permission' as const, decision: 'rejected' as const };
          },
        });
      const first = await gateFor().authorize(subject);
      expect(first.decision).toBe('allowed-once');
      expect(
        (await host.security.rules('workspace-a')).filter((rule) => rule.scope === 'workspace'),
      ).toHaveLength(1);
      for (const unattended of [false, true]) {
        const next = await gateFor(unattended).authorize({
          ...subject,
          callId: `next-${String(unattended)}`,
        });
        expect(next).toMatchObject({
          decision: 'allowed-once',
          decisionSource: 'allow-rule',
          matchedRuleId: first.matchedRuleId,
        });
      }
      expect(asked).toBe(1);
      for (const changed of [
        {
          ...target,
          commandHash: createHash('sha256').update('Get-Content package.json').digest('hex'),
        },
        { ...target, cwd: path.join(workspace.scope.root, 'subdir') },
      ]) {
        expect(
          (
            await gateFor().authorize({
              ...subject,
              callId: `changed-${String(asked)}`,
              target: changed,
            })
          ).decision,
        ).toBe('rejected');
      }
      expect(asked).toBe(3);
      const rules = await host.security.rules('workspace-a');
      expect(rules).toHaveLength(1);
      expect(
        (await host.security.audit.query()).items.filter(
          (event) => event.decisionSource === 'allow-rule',
        ),
      ).toHaveLength(2);
    });
  });
  it('根目录和运行时关键数据不生成可持久候选', async () => {
    await withHost(async (host) => {
      await openWorkspace(host, 'workspace-a');
      const workspace = await host.workspaceOf('workspace-a');
      const session = openSessionContext(workspace, { sessionId: 'safety' });
      await host.security.writeSettings(undefined, 'user', { mode: 'strict' });
      const policy = host.security.policyFor({
        workspaceId: 'workspace-a',
        session: session.log,
        unattended: false,
      });
      const requests: PermissionRequest[] = [];
      const gate = createApprovalGate({
        policy,
        permission: async (request) => {
          requests.push(request);
          return { type: 'permission', decision: 'cancelled' };
        },
      });
      for (const root of [path.parse(host.process.home).root, host.process.home]) {
        await gate.authorize({
          callId: root,
          toolName: 'Write',
          input: { path: root },
          effect: 'write',
          target: { kind: 'path', root, access: 'write' },
        });
      }
      expect(requests).toHaveLength(2);
      expect(
        requests.map((request) => request.candidates?.map((candidate) => candidate.scope)),
      ).toEqual([
        ['call', 'call'],
        ['call', 'call'],
      ]);
      expect(await host.security.rules('workspace-a')).toEqual([]);
    });
  });

  it('严格模式的真实宿主预批准看见精确命令，自动裁决留在中央审计', async () => {
    await withHost(async (host) => {
      await openWorkspace(host, 'workspace-a');
      const workspace = await host.workspaceOf('workspace-a');
      const session = openSessionContext(workspace, { sessionId: 'preapproved' });
      await host.security.writeSettings(undefined, 'user', { mode: 'strict' });
      const policy = host.security.policyFor({
        workspaceId: 'workspace-a',
        session: session.log,
        unattended: true,
        preapproval: parseUnattendedPreapproval({
          approvedMode: 'workspace-write',
          allowedViolations: ['command.exact'],
        }),
      });
      const outcome = await createApprovalGate({ policy }).authorize({
        callId: 'shell-1',
        toolName: 'Bash',
        input: { command: 'printf approved' },
        effect: 'process',
        target: {
          kind: 'command',
          shell: 'bash',
          cwd: workspace.scope.root,
          sandboxMode: 'workspace-write',
          commandHash: 'a'.repeat(64),
        },
      });
      expect(outcome.decisionSource).toBe('task-preapproval');
      expect(outcome.decision).toBe('allowed-once');
      expect((await host.security.audit.query()).items).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            type: 'approval.resolved',
            decisionSource: 'task-preapproval',
          }),
        ]),
      );
    });
  });
});

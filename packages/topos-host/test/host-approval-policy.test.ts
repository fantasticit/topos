import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  openSessionContext,
  parseUnattendedPreapproval,
  type PermissionRequest,
} from '@topos/core';
import { createApprovalGate } from '@topos/core/extension';
import { openWorkspace, withHost } from '@/../test/support.js';

describe('宿主审批策略接线', () => {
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

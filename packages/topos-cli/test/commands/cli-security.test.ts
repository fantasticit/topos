import { createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';
import { createApprovalRuleStore, openSessionContext, type ApprovalSubject } from '@topos/core';
import { createApprovalGate } from '@topos/core/extension';
import { createCliApprovalPolicy } from '@/commands/cli-security.js';
import { openProcess, openWorkspace } from '@/commands/runtime.js';
import { makeHome } from '@/../test/fixtures/agent-home.js';

it('CLI 读取共享工作区规则，后台运行参数变化放行；CLI 新建模式亦落在共享目录', async () => {
  const temp = makeHome();
  const runtime = openProcess({ home: temp.home, homedir: temp.home, env: {} });
  try {
    const root = path.join(temp.home, 'project');
    mkdirSync(root);
    const workspace = await openWorkspace(runtime, {
      userId: 'local',
      workspaceId: 'patterns',
      createIfMissing: true,
      root,
    });
    const session = openSessionContext(workspace, { sessionId: 'cli-patterns' });
    const docs = runtime.storage.createDocStore(
      runtime.layout.workspace('local', 'patterns').security,
    );
    const shared = createApprovalRuleStore(docs);
    const environment = {
      shell: 'powershell',
      cwd: workspace.scope.root,
      sandboxMode: 'danger-full-access',
    } as const;
    await shared.save({
      id: 'shared',
      scope: 'workspace',
      effect: 'allow',
      enabled: true,
      createdAt: new Date().toISOString(),
      matcher: {
        kind: 'command-pattern',
        ...environment,
        patterns: ['Get-Content *'],
      },
    });
    const subject = (command: string): ApprovalSubject => ({
      callId: command,
      toolName: 'PowerShell',
      effect: 'process',
      input: { command },
      target: {
        kind: 'command',
        ...environment,
        commandHash: createHash('sha256').update(command).digest('hex'),
      },
    });
    const unattended = createApprovalGate({ policy: createCliApprovalPolicy(session, true) });
    expect((await unattended.authorize(subject('Get-Content second.md'))).decisionSource).toBe(
      'allow-rule',
    );
    expect((await unattended.authorize(subject('Get-Content a; Remove-Item b'))).decision).toBe(
      'unavailable',
    );
    const interactive = createApprovalGate({
      policy: createCliApprovalPolicy(session),
      permission: async (request) => {
        const candidate = request.candidates?.find(
          (one) =>
            one.scope === 'workspace' &&
            one.action === 'allow' &&
            one.matcher?.kind === 'command-pattern',
        );
        return { type: 'permission', decision: 'allowed-once', candidateId: candidate!.id };
      },
    });
    expect((await interactive.authorize(subject('Select-Object Name'))).decision).toBe(
      'allowed-once',
    );
    expect((await createApprovalRuleStore(docs).list()).map((rule) => rule.matcher)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'command-pattern', patterns: ['Select-Object *'] }),
      ]),
    );
  } finally {
    await runtime.dispose();
    await temp.cleanup();
  }
});

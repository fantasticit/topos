import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';
import { openSessionContext, writeApprovalSettings } from '@topos/core';
import { createApprovalGate } from '@topos/core/extension';
import { createCliApprovalPolicy } from '@/commands/cli-security.js';
import { openProcess, openWorkspace } from '@/commands/runtime.js';
import { makeHome } from '@/../test/fixtures/agent-home.js';

function barrier() {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

it.each([
  ['workspace', true],
  ['workspace', false],
  ['session', true],
  ['session', false],
] as const)('CLI %s 授权仅在审计成功后发布：失败=%s', async (scope, fails) => {
  const temp = makeHome();
  const runtime = openProcess({ home: temp.home, homedir: temp.home, env: {} });
  try {
    const root = path.join(temp.home, 'project');
    mkdirSync(root);
    const workspace = await openWorkspace(runtime, {
      userId: 'local',
      workspaceId: 'publication',
      createIfMissing: true,
      root,
    });
    const session = openSessionContext(workspace, { sessionId: 'publication' });
    await writeApprovalSettings(
      runtime.storage.createDocStore(runtime.layout.workspace('local', 'publication').security),
      { mode: 'strict' },
    );
    const policy = createCliApprovalPolicy(session);
    const entered = barrier();
    const release = barrier();
    const original = policy.audit!;
    const gate = createApprovalGate({
      policy: {
        ...policy,
        audit: {
          ...original,
          resolved: async (outcome) => {
            entered.release();
            await release.promise;
            if (fails) {
              throw new Error('裁决写入失败');
            }
            await original.resolved(outcome);
          },
        },
      },
      permission: async (request) => ({
        type: 'permission',
        decision: 'allowed-once',
        candidateId: request.candidates!.find(
          (item) => item.scope === scope && item.action === 'allow',
        )!.id,
      }),
    });
    const subject = {
      callId: 'first',
      toolName: 'NetworkProbe',
      input: {},
      effect: 'external',
      target: { kind: 'network', protocol: 'https', host: 'localhost', port: 9443 },
    } as const;
    const first = gate.authorize(subject);
    await entered.promise;
    const inherited = createApprovalGate({ policy: createCliApprovalPolicy(session, true) });
    let during;
    try {
      during = await inherited.authorize({ ...subject, callId: 'concurrent' });
    } finally {
      release.release();
    }
    expect(await first).toMatchObject(
      fails
        ? { decision: 'rejected', decisionSource: 'audit-failure' }
        : { decision: 'allowed-once', actualScope: scope },
    );
    expect(during).toMatchObject({ decision: 'unavailable', decisionSource: 'no-channel' });
    expect(await inherited.authorize({ ...subject, callId: 'later' })).toMatchObject(
      fails
        ? { decision: 'unavailable', decisionSource: 'no-channel' }
        : { decision: 'allowed-once', decisionSource: 'allow-rule' },
    );
    expect((await policy.load()).rules).toHaveLength(fails ? 0 : 1);
  } finally {
    await runtime.dispose();
    await temp.cleanup();
  }
});

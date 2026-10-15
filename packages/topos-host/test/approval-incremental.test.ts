import { expect, it } from 'vitest';
import { openSessionContext, type SessionEvent } from '@topos/core';
import { openWorkspace, withHost } from '@/../test/support.js';

it('同一宿主策略只重新折叠增量，已撤销的任务授权不再进入下一次裁决', async () => {
  await withHost(async (host) => {
    await openWorkspace(host, 'incremental');
    const workspace = await host.workspaceOf('incremental');
    const session = openSessionContext(workspace, { sessionId: 'history' });
    await session.log.append(
      Array.from({ length: 5000 }, (): SessionEvent => ({ type: 'user.message', text: '历史' })),
    );
    const grant: SessionEvent = {
      type: 'approval.resolved',
      approvalId: 'approval',
      auditId: 'audit',
      source: 'user',
      decision: 'allowed-once',
      matchedRuleId: 'task-rule',
      ruleScope: 'session',
      ruleActive: true,
      actualScope: { kind: 'path', root: workspace.scope.root, access: 'write' },
    };
    await session.log.append([grant]);
    let events = 0;
    const policy = host.security.policyFor({
      workspaceId: 'incremental',
      unattended: true,
      session: {
        ...session.log,
        lastSeq: () => session.log.lastSeq(),
        async *read(fromSeq) {
          for await (const record of session.log.read(fromSeq)) {
            events += 1;
            yield record;
          }
        },
      },
    });
    expect((await policy.load()).rules.map((rule) => rule.id)).toEqual(['task-rule']);
    events = 0;
    await session.log.append([{ ...grant, decision: 'rejected', ruleActive: false }]);
    expect((await policy.load()).rules).toEqual([]);
    expect(events).toBe(1);
  });
});

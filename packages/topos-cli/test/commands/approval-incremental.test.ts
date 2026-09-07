import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';
import { openSessionContext, type SessionEvent } from '@topos/core';
import { createCliApprovalPolicy } from '@/commands/cli-security.js';
import { openProcess, openWorkspace } from '@/commands/runtime.js';
import { makeHome } from '@/../test/fixtures/agent-home.js';

it('CLI 下一次审批只消费追加的撤销事件，不重新读整份会话', async () => {
  const temp = makeHome();
  const runtime = openProcess({ home: temp.home, homedir: temp.home, env: {} });
  try {
    const root = path.join(temp.home, 'project');
    mkdirSync(root);
    const workspace = await openWorkspace(runtime, {
      userId: 'local',
      workspaceId: 'incremental',
      createIfMissing: true,
      root,
    });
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
      actualScope: { kind: 'path', root, access: 'write' },
    };
    await session.log.append([grant]);
    let events = 0;
    const original = session.log.read.bind(session.log);
    session.log.read = async function* (fromSeq) {
      for await (const record of original(fromSeq)) {
        events += 1;
        yield record;
      }
    };
    const policy = createCliApprovalPolicy(session, true);
    expect((await policy.load()).rules.map((rule) => rule.id)).toEqual(['task-rule']);
    events = 0;
    await session.log.append([{ ...grant, decision: 'rejected', ruleActive: false }]);
    expect((await policy.load()).rules).toEqual([]);
    expect(events).toBe(1);
  } finally {
    await runtime.dispose();
    await temp.cleanup();
  }
});

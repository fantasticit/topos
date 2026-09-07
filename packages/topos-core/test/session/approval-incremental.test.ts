import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createSessionApprovalRuleReader } from '@/session/approval';
import { openSessionLog } from '@/session/log';
import type { SessionEvent } from '@/session/types';
import { createLocalEventStore } from '@/store/local/event-store';

const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) {
    await rm(root, { recursive: true, force: true });
  }
});
const grant: SessionEvent = {
  type: 'approval.resolved',
  approvalId: 'approval',
  auditId: 'audit',
  decision: 'allowed-once',
  source: 'user',
  matchedRuleId: 'rule',
  actualScope: { kind: 'path', root: 'C:/workspace/reports', access: 'write' },
  ruleScope: 'session',
  ruleActive: true,
};

describe('会话授权增量投影', () => {
  it('历史只折叠一次，另一实例追加撤销后下一次读取与重启均不得保留授权', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'topos-rule-reader-'));
    roots.push(root);
    const log = openSessionLog({
      store: createLocalEventStore<SessionEvent>({ root }),
      sessionId: 'session',
    });
    await log.append(
      Array.from({ length: 5000 }, () => ({ type: 'user.message', text: '历史' }) as const),
    );
    await log.append([grant]);
    const read = log.read.bind(log);
    let observed = 0;
    const reader = createSessionApprovalRuleReader({
      ...log,
      async *read(fromSeq) {
        for await (const record of read(fromSeq)) {
          observed += 1;
          yield record;
        }
      },
    });
    expect((await reader()).map((rule) => rule.id)).toEqual(['rule']);
    expect(observed).toBe(5001);
    observed = 0;
    const external = openSessionLog({
      store: createLocalEventStore<SessionEvent>({ root }),
      sessionId: 'session',
    });
    await external.append([{ ...grant, decision: 'rejected', ruleActive: false }]);
    expect(await reader()).toEqual([]);
    expect(observed).toBe(1);
    expect(await createSessionApprovalRuleReader(external)()).toEqual([]);
  });

  it('读取中途失败不提交半份投影和游标，重试完整应用撤销且并发读取串行', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'topos-rule-reader-'));
    roots.push(root);
    const log = openSessionLog({
      store: createLocalEventStore<SessionEvent>({ root }),
      sessionId: 'session',
    });
    await log.append([grant]);
    let fail = false;
    const reader = createSessionApprovalRuleReader({
      ...log,
      async *read(fromSeq) {
        for await (const record of log.read(fromSeq)) {
          yield record;
          if (fail) {
            throw new Error('读取中断');
          }
        }
      },
    });
    expect((await reader()).map((rule) => rule.id)).toEqual(['rule']);
    await log.append([{ ...grant, decision: 'rejected', ruleActive: false }]);
    fail = true;
    await expect(reader()).rejects.toThrow();
    fail = false;
    expect(await Promise.all([reader(), reader()])).toEqual([[], []]);
  });
});

import type { ApprovalRule } from '../security/approval-policy.js';

import type { SessionEvent } from './types.js';
import type { SessionLog } from './log.js';
import { StoreError } from '../store/types.js';

/** 每次先读事实增量；游标与投影仅在整次读取成功后提交，异常不能复用旧的允许结论。 */
export function createSessionApprovalRuleReader(session: SessionLog) {
  let cursor = 0;
  let rules = new Map<string, ApprovalRule>();
  let queue: Promise<unknown> = Promise.resolve();
  const refresh = async () => {
    if ((await session.lastSeq()) < cursor) {
      throw new StoreError('CORRUPT_SEGMENT', '会话日志已回退，不能继续使用此前的审批授权。');
    }
    const next = new Map(rules);
    let position = cursor;
    for await (const record of session.read(cursor)) {
      if (record.seq !== position + 1) {
        throw new StoreError('CORRUPT_SEGMENT', '会话审批增量不连续，本次操作未执行。');
      }
      foldInto(next, record.value);
      position = record.seq;
    }
    rules = next;
    cursor = position;
    return structuredClone([...rules.values()]);
  };
  return () => {
    const task = queue.then(refresh);
    queue = task.catch(() => undefined);
    return task;
  };
}

/**
 * 完整重放和增量读取使用同一折叠规则；投影不是独立的授权事实。完整重放另带出每条规则的来源：
 * 同一审批编号的请求事件里的工具名，没有对应请求事件的规则不带来源。
 */
export function foldSessionApprovalRules(events: readonly SessionEvent[]): readonly ApprovalRule[] {
  const rules = new Map<string, ApprovalRule>();
  const origins = new Map<string, string>();
  for (const event of events) {
    foldInto(rules, event, origins);
  }
  return [...rules.values()];
}

function foldInto(
  rules: Map<string, ApprovalRule>,
  event: SessionEvent,
  origins?: Map<string, string>,
): void {
  if (event.type === 'approval.requested') {
    origins?.set(event.approvalId, event.toolName);
    return;
  }
  if (
    event.type !== 'approval.resolved' ||
    event.ruleScope !== 'session' ||
    event.actualScope === undefined
  ) {
    return;
  }
  if (event.decision !== 'allowed-once' && event.decision !== 'rejected') {
    return;
  }
  const id = event.matchedRuleId ?? event.approvalId;
  if (event.ruleActive === false) {
    rules.delete(id);
    return;
  }
  const toolName = origins?.get(event.approvalId);
  rules.set(id, {
    ...(toolName === undefined ? {} : { origin: { toolName } }),
    id,
    effect: event.decision === 'allowed-once' ? 'allow' : 'deny',
    scope: 'session',
    matcher: event.actualScope,
    enabled: true,
    createdAt: new Date(event.at ?? 0).toISOString(),
  });
}

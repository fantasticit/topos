import type { ApprovalRule } from '../security/approval-policy.js';

import type { SessionEvent } from './types.js';

/** 每次调用前从会话事实链重新折叠，避免进程内缓存成为另一份真相。 */
export function foldSessionApprovalRules(events: readonly SessionEvent[]): readonly ApprovalRule[] {
  const rules = new Map<string, ApprovalRule>();
  for (const event of events) {
    if (
      event.type !== 'approval.resolved' ||
      event.ruleScope !== 'session' ||
      event.actualScope === undefined
    ) {
      continue;
    }
    if (event.decision !== 'allowed-once' && event.decision !== 'rejected') {
      continue;
    }
    const id = event.matchedRuleId ?? event.approvalId;
    if (event.ruleActive === false) {
      rules.delete(id);
      continue;
    }
    rules.set(id, {
      id,
      effect: event.decision === 'allowed-once' ? 'allow' : 'deny',
      scope: 'session',
      matcher: event.actualScope,
      enabled: true,
      createdAt: new Date(event.at ?? 0).toISOString(),
    });
  }
  return [...rules.values()];
}

import { ControlError } from '@topos/core/plugin-control';
import { controlContribution } from '@topos/plugin-node-api';

export const MEMBER_COLLAPSE_METHODS = [
  'team.cards.collapse.read',
  'team.cards.collapse.write',
] as const;

const MAX_AGE_MS = 24 * 60 * 60 * 1000;
const MAX_ENTRIES = 1024;

interface Entry {
  readonly collapsed: boolean;
  readonly touchedAt: number;
}

function requiredString(value: unknown): string {
  if (typeof value !== 'string' || value === '') {
    throw new ControlError('INVALID_PARAMS', '成员卡状态需要有效标识。', { rpcCode: -32602 });
  }
  return value;
}

/** 状态只活在插件进程中；Map 插入顺序也是容量淘汰顺序。 */
export function createMemberCollapseControl(now: () => number = Date.now) {
  const entries = new Map<string, Entry>();
  const keyOf = (workspaceId: string, sessionId: string, cardId: string) =>
    JSON.stringify([workspaceId, sessionId, cardId]);
  const prune = () => {
    for (const [key, value] of entries) {
      if (now() - value.touchedAt >= MAX_AGE_MS) {
        entries.delete(key);
      }
    }
    while (entries.size > MAX_ENTRIES) {
      entries.delete(entries.keys().next().value as string);
    }
  };
  return controlContribution(MEMBER_COLLAPSE_METHODS, async (context, method, params) => {
    const workspaceId = requiredString(context.workspaceId);
    const sessionId = requiredString(params.sessionId);
    prune();
    if (method === 'team.cards.collapse.read') {
      if (!Array.isArray(params.cardIds) || !params.cardIds.every((id) => typeof id === 'string')) {
        throw new ControlError('INVALID_PARAMS', '成员卡状态需要卡片标识列表。', {
          rpcCode: -32602,
        });
      }
      const result: Record<string, boolean> = {};
      for (const cardId of params.cardIds as string[]) {
        const entry = entries.get(keyOf(workspaceId, sessionId, cardId));
        if (entry !== undefined) {
          result[cardId] = entry.collapsed;
        }
      }
      return result;
    }
    if (method === 'team.cards.collapse.write' && typeof params.collapsed === 'boolean') {
      const key = keyOf(workspaceId, sessionId, requiredString(params.cardId));
      entries.delete(key);
      entries.set(key, { collapsed: params.collapsed, touchedAt: now() });
      prune();
      return { saved: true };
    }
    throw new ControlError('INVALID_PARAMS', '成员卡状态参数无效。', { rpcCode: -32602 });
  });
}

export const memberCollapseControl = createMemberCollapseControl();

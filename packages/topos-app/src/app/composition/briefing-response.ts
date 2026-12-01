import type { BriefingItem, BriefingResult, BriefingSnapshot } from './briefing-types.js';

function invalid(): never {
  throw new Error('简报数据不完整或归属不符，请刷新重试；输入仍可使用。');
}
function scoped(value: unknown, workspaceId: string): value is BriefingResult {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const one = value as BriefingResult;
  return (
    one.workspaceId === workspaceId &&
    typeof one.revision === 'string' &&
    Array.isArray(one.items) &&
    one.items.every(
      (item: BriefingItem) =>
        item !== null &&
        item.workspaceId === workspaceId &&
        typeof item.ref === 'string' &&
        typeof item.sessionId === 'string' &&
        typeof item.title === 'string' &&
        ['working', 'decision', 'delivered', 'failed'].includes(item.kind),
    )
  );
}
export function briefingSource(value: unknown, workspaceId: string): BriefingSnapshot {
  const one = value as BriefingSnapshot;
  if (
    !scoped(value, workspaceId) ||
    typeof one.modelReady !== 'boolean' ||
    !Array.isArray(one.issues)
  ) {
    return invalid();
  }
  if (
    one.previous !== null &&
    (!scoped(one.previous, workspaceId) || !Number.isFinite(one.previous.generatedAt))
  ) {
    return invalid();
  }
  return one;
}
export function briefingResult(value: unknown, workspaceId: string): BriefingResult {
  if (!scoped(value, workspaceId) || !Number.isFinite(value.generatedAt)) {
    return invalid();
  }
  return value;
}

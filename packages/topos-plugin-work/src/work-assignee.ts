import type { WorkAssignee } from './types.js';

function comparable(value: unknown, seen: Set<object>): unknown {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((entry) => comparable(entry, seen));
  }
  if (typeof value !== 'object' || seen.has(value)) {
    throw new TypeError('assignee 不是可比较的 JSON 值');
  }
  seen.add(value);
  try {
    const record = value as Record<string, unknown>;
    return Object.fromEntries(
      Object.keys(record)
        .sort()
        .map((key) => [key, comparable(record[key], seen)]),
    );
  } finally {
    seen.delete(value);
  }
}

/** 完整比较执行者信封；无法证明相同时一律返回 false。 */
export function sameWorkAssignee(left: WorkAssignee, right: WorkAssignee): boolean {
  try {
    return (
      JSON.stringify(comparable(left, new Set())) === JSON.stringify(comparable(right, new Set()))
    );
  } catch {
    return false;
  }
}

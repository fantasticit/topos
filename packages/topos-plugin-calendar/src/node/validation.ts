import type { CalendarItem } from './store.js';

function text(value: unknown, max: number, required = false): string {
  if (typeof value !== 'string' || value.length > max || (required && !value.trim())) {
    throw new Error('事项内容无效，请检查名称和备注后重试。');
  }
  return value.trim();
}
export function calendarDate(value: unknown): string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new Error('计划日期无效，请选择有效日期。');
  }
  const time = Date.parse(`${value}T00:00:00Z`);
  if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== value) {
    throw new Error('计划日期无效，请选择有效日期。');
  }
  return value;
}
function instant(value: unknown): number | null {
  if (value === null || value === undefined) {
    return null;
  }
  if (
    typeof value !== 'number' ||
    !Number.isSafeInteger(value) ||
    value < 0 ||
    value > 253402300799999
  ) {
    throw new Error('事项时间无效，请重新选择截止或提醒时间。');
  }
  return value;
}
export function calendarFields(
  input: Record<string, unknown>,
): Pick<
  CalendarItem,
  'title' | 'date' | 'notes' | 'priority' | 'status' | 'dueAt' | 'remindAt' | 'workspaceId'
> {
  const priority = input.priority ?? 'normal';
  const status = input.status ?? 'open';
  if (priority !== 'high' && priority !== 'normal' && priority !== 'low') {
    throw new Error('优先级无效，请选择高、普通或低。');
  }
  if (status !== 'open' && status !== 'done') {
    throw new Error('事项状态无效，请重新加载日历后重试。');
  }
  const dueAt = instant(input.dueAt);
  const remindAt = instant(input.remindAt);
  if (dueAt !== null && remindAt !== null && remindAt > dueAt) {
    throw new Error('提醒晚于截止时间，请调整提醒时间。');
  }
  return {
    title: text(input.title, 300, true),
    date: calendarDate(input.date),
    notes: text(input.notes ?? '', 10000),
    priority,
    status,
    dueAt,
    remindAt,
    workspaceId: input.workspaceId == null ? null : text(input.workspaceId, 200, true),
  };
}
export function assertRevision(existing: CalendarItem | undefined, input: Record<string, unknown>) {
  if ((input.id !== undefined && existing === undefined) || existing?.revision !== input.revision) {
    throw new Error('事项已被修改或删除，请重新加载后再保存。');
  }
}

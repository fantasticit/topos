import type { CalendarItem } from '../model/calendar.js';
function instant(value: unknown): boolean {
  return (
    typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    value >= 0 &&
    value <= 253402300799999
  );
}
function nullableInstant(value: unknown): boolean {
  return value === null || instant(value);
}
function validNotes(one: Record<string, unknown>): boolean {
  return (
    typeof one.notes === 'string' &&
    (one.notesHtml === undefined || typeof one.notesHtml === 'string')
  );
}
function validSource(value: unknown): boolean {
  if (value === undefined) {
    return true;
  }
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const source = value as Record<string, unknown>;
  return (
    ['outlook', 'qq'].includes(String(source.provider)) &&
    typeof source.account === 'string' &&
    typeof source.externalId === 'string' &&
    instant(source.startAt) &&
    instant(source.endAt) &&
    typeof source.allDay === 'boolean' &&
    typeof source.cancelled === 'boolean'
  );
}
function validItem(value: unknown): value is CalendarItem {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const one = value as Record<string, unknown>;
  const date = typeof one.date === 'string' ? one.date : '';
  const time = Date.parse(`${date}T00:00:00Z`);
  return (
    typeof one.id === 'string' &&
    one.id.length > 0 &&
    typeof one.title === 'string' &&
    validSource(one.source) &&
    /^\d{4}-\d{2}-\d{2}$/.test(date) &&
    Number.isFinite(time) &&
    new Date(time).toISOString().slice(0, 10) === date &&
    Number.isSafeInteger(one.revision) &&
    Number(one.revision) > 0 &&
    validNotes(one) &&
    ['high', 'normal', 'low'].includes(String(one.priority)) &&
    ['open', 'done'].includes(String(one.status)) &&
    (one.workspaceId === null || typeof one.workspaceId === 'string') &&
    ['dueAt', 'remindAt', 'completedAt', 'acknowledgedAt', 'notifiedAt'].every((key) =>
      nullableInstant(one[key]),
    ) &&
    instant(one.createdAt) &&
    instant(one.updatedAt)
  );
}
export function calendarItems(value: unknown): CalendarItem[] {
  if (
    typeof value !== 'object' ||
    value === null ||
    !('items' in value) ||
    !Array.isArray(value.items)
  ) {
    throw new Error('日历响应无效，请重新连接后重试。');
  }
  if (
    !value.items.every(validItem) ||
    new Set(value.items.map((one) => one.id)).size !== value.items.length
  ) {
    throw new Error('事项记录无效，请检查本地数据。');
  }
  return value.items;
}

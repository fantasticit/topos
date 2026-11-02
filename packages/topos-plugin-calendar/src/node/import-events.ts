import { randomUUID } from 'node:crypto';
import type { CalendarItem, CalendarSource } from '../types.js';

export interface Meeting {
  externalId: string;
  title: string;
  notes: string;
  notesHtml?: string | undefined;
  startAt: number;
  endAt: number;
  allDay: boolean;
  cancelled: boolean;
  remindAt: number | null;
}
function localDate(timestamp: number) {
  const value = new Date(timestamp);
  return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`;
}
export function importMeetings(
  items: CalendarItem[],
  provider: CalendarSource['provider'],
  account: string,
  events: Meeting[],
  from: number,
  to: number,
  now: number,
) {
  const incoming = new Set(events.map((one) => one.externalId));
  for (const item of items) {
    const source = item.source;
    if (
      source?.provider === provider &&
      source.account === account &&
      source.startAt >= from &&
      source.startAt < to &&
      !incoming.has(source.externalId) &&
      !source.cancelled
    ) {
      item.source = { ...source, cancelled: true };
      item.remindAt = null;
      item.updatedAt = now;
      item.revision++;
    }
  }
  for (const event of events) {
    const existing = items.find(
      (one) =>
        one.source?.provider === provider &&
        one.source.account === account &&
        one.source.externalId === event.externalId,
    );
    const source: CalendarSource = {
      provider,
      account,
      externalId: event.externalId,
      startAt: event.startAt,
      endAt: event.endAt,
      allDay: event.allDay,
      cancelled: event.cancelled,
    };
    const fields = {
      source,
      title: event.title,
      notes: event.notes,
      notesHtml: event.notesHtml,
      date: localDate(event.startAt),
      dueAt: event.endAt,
      remindAt: event.cancelled || event.endAt <= now ? null : event.remindAt,
    };
    if (
      existing &&
      Object.entries(fields).every(
        ([key, value]) =>
          JSON.stringify(existing[key as keyof CalendarItem]) === JSON.stringify(value),
      )
    ) {
      continue;
    }
    const item: CalendarItem = {
      id: randomUUID(),
      revision: 0,
      priority: 'normal',
      status: 'open',
      workspaceId: null,
      completedAt: null,
      createdAt: now,
      acknowledgedAt: null,
      notifiedAt: null,
      ...existing,
      ...fields,
      updatedAt: now,
    };
    item.revision++;
    if (existing?.remindAt !== item.remindAt) {
      item.acknowledgedAt = null;
      item.notifiedAt = null;
    }
    if (existing) {
      items[items.indexOf(existing)] = item;
    } else {
      items.push(item);
    }
  }
}

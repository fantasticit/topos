import { randomUUID } from 'node:crypto';
import { assertRevision, calendarFields } from './validation.js';
import { importMeetings, type Meeting } from './import-events.js';
import type { CalendarSource } from '../types.js';

import type { CalendarItem } from '../types.js';
export type { CalendarItem } from '../types.js';
export interface CalendarDocuments {
  read(key: string): Promise<string | null>;
  write(key: string, value: string): Promise<void>;
}
const queues = new WeakMap<CalendarDocuments, Promise<unknown>>();
function needsReminder(one: CalendarItem, now: number): boolean {
  return (
    one.status === 'open' &&
    one.remindAt !== null &&
    one.remindAt <= now &&
    one.acknowledgedAt === null
  );
}
export function calendarStore(docs: CalendarDocuments, userId: string, now = Date.now) {
  if (!/^[\w-]+$/.test(userId)) {
    throw new Error('用户标识无效，无法读取日历。');
  }
  const key = `users/${userId}/calendar/items.json`;
  const list = async (): Promise<CalendarItem[]> => {
    const raw = await docs.read(key);
    if (raw === null) {
      return [];
    }
    const doc = JSON.parse(raw) as { version: number; items: CalendarItem[] };
    if (doc.version !== 1 || !Array.isArray(doc.items)) {
      throw new Error('日历记录无法读取，请检查本地数据后重试。');
    }
    return doc.items;
  };
  const change = <T>(apply: (items: CalendarItem[]) => T | Promise<T>) => {
    const next = (queues.get(docs) ?? Promise.resolve()).then(async () => {
      const items = await list();
      const result = await apply(items);
      await docs.write(key, JSON.stringify({ version: 1, items }));
      return result;
    });
    queues.set(
      docs,
      next.catch(() => undefined),
    );
    return next;
  };
  return {
    list,
    importMeetings: (
      provider: CalendarSource['provider'],
      account: string,
      events: Meeting[],
      from: number,
      to: number,
      guard?: () => Promise<void>,
    ) =>
      change(async (items) => {
        await guard?.();
        importMeetings(items, provider, account, events, from, to, now());
      }),
    reminders: async () => (await list()).filter((one) => needsReminder(one, now())),
    receipt: (
      id: string,
      remindAt: unknown,
      kind: 'acknowledged' | 'notified',
      revision: unknown,
    ) =>
      change((items) => {
        const one = items.find((item) => item.id === id);
        if (
          one !== undefined &&
          one.remindAt === remindAt &&
          one.revision === revision &&
          one.status === 'open'
        ) {
          if (kind === 'acknowledged') {
            one.acknowledgedAt = now();
          } else {
            one.notifiedAt = now();
          }
        }
      }),
    remove: (id: string, revision: unknown) =>
      change((items) => {
        const one = items.find((item) => item.id === id);
        assertRevision(one, { id, revision });
        if (one?.source) {
          throw new Error('同步会议请在来源日历中删除。');
        }
        items.splice(
          items.findIndex((item) => item.id === id),
          1,
        );
      }),
    save: (input: Record<string, unknown>) => change((items) => saveItem(items, input, now)),
  };
}

function saveItem(items: CalendarItem[], input: Record<string, unknown>, now: () => number) {
  const existing = items.find((one) => one.id === input.id);
  if (existing?.source) {
    throw new Error('同步会议请在来源日历中修改。');
  }
  assertRevision(existing, input);
  const fields = calendarFields({ ...existing, ...input });
  const item: CalendarItem = {
    id: randomUUID(),
    revision: 0,
    completedAt: null,
    createdAt: now(),
    acknowledgedAt: null,
    notifiedAt: null,
    ...existing,
    ...fields,
    updatedAt: now(),
  };
  if (
    existing?.remindAt !== item.remindAt ||
    (existing?.status === 'done' && item.status === 'open')
  ) {
    item.acknowledgedAt = null;
    item.notifiedAt = null;
  }
  item.revision = (existing?.revision ?? 0) + 1;
  item.completedAt = item.status === 'done' ? (existing?.completedAt ?? now()) : null;
  if (existing === undefined) {
    items.push(item);
  } else {
    items[items.indexOf(existing)] = item;
  }
  return item;
}

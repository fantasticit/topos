import ical, { type VEvent, type ParameterValue } from 'node-ical';
import type { Meeting } from '../import-events.js';
export interface Invitation {
  key: string;
  sequence: number;
  stamp: number;
  body: string;
}
function content(value: ParameterValue | undefined) {
  return typeof value === 'string' ? value : (value?.val ?? '');
}
function keyOf(event: VEvent) {
  return `${event.uid}:${event.recurrenceid?.toISOString() ?? ''}`;
}
async function parsed(body: string) {
  if (
    body.length > 256 * 1024 ||
    /FREQ=(SECONDLY|MINUTELY|HOURLY)|BYSECOND=|BYMINUTE=/i.test(body)
  ) {
    throw new Error('会议邀请过大或重复频率过高，暂时无法同步。');
  }
  const doc = await ical.async.parseICS(body);
  if (
    doc.vcalendar?.method &&
    !['REQUEST', 'PUBLISH', 'CANCEL'].includes(String(doc.vcalendar.method).toUpperCase())
  ) {
    return [];
  }
  const events: VEvent[] = [];
  for (const entry of Object.values(doc)) {
    if (entry?.type !== 'VEVENT') {
      continue;
    }
    if (String(doc.vcalendar?.method).toUpperCase() === 'CANCEL') {
      entry.status = 'CANCELLED';
    }
    events.push(entry, ...(Object.values(entry.recurrences ?? {}) as VEvent[]));
  }
  if (events.length === 0) {
    throw new Error('会议附件中没有可识别的日程。');
  }
  return events;
}
export async function invitations(
  previous: Invitation[],
  bodies: string[],
  from: number,
  to: number,
) {
  const records = new Map(previous.map((one) => [one.key, one]));
  for (const body of bodies) {
    for (const event of await parsed(body)) {
      if (!event.uid) {
        throw new Error('会议邀请缺少标识。');
      }
      const key = keyOf(event);
      const version = {
        key,
        sequence: event.sequence ?? 0,
        stamp: event.dtstamp?.getTime() ?? 0,
        body,
      };
      const existing = records.get(key);
      if (
        !existing ||
        version.sequence > existing.sequence ||
        (version.sequence === existing.sequence && version.stamp > existing.stamp)
      ) {
        records.set(key, version);
      }
    }
  }
  if (
    records.size > 10000 ||
    [...records.values()].reduce((total, one) => total + one.body.length, 0) > 16 * 1024 * 1024
  ) {
    throw new Error('会议邀请数量超出同步上限。');
  }
  const selected = new Map<string, VEvent>();
  for (const record of records.values()) {
    const event = (await parsed(record.body)).find((one) => keyOf(one) === record.key);
    if (event) {
      selected.set(record.key, event);
    }
  }
  const meetings = expandMeetings(selected, from, to);
  return { records: [...records.values()], meetings };
}

function expandMeetings(selected: Map<string, VEvent>, from: number, to: number) {
  const meetings: Meeting[] = [];
  for (const event of selected.values()) {
    if (event.recurrenceid) {
      if (!selected.has(`${event.uid}:`)) {
        throw new Error('收到单次会议变更，但缺少原始系列邀请。请将原始邀请移回收件箱并重新连接。');
      }
      continue;
    }
    if (!(event.start instanceof Date) || !Number.isFinite(event.start.getTime())) {
      // 无日期的整组取消通过保留空系列快照撤销旧提醒。
      if (event.status === 'CANCELLED') {
        continue;
      }
      throw new Error('会议邀请缺少有效开始时间。');
    }
    event.recurrences = {};
    for (const override of selected.values()) {
      if (override.uid === event.uid && override.recurrenceid) {
        const date = override.recurrenceid;
        const key = date.dateOnly
          ? `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
          : date.toISOString();
        event.recurrences[key] = override;
      }
    }
    const occurrences = ical.expandRecurringEvent(event, {
      from: new Date(from),
      to: new Date(to),
      expandOngoing: true,
    });
    if (occurrences.length > 2000) {
      throw new Error('重复会议数量超出同步上限。');
    }
    for (const instance of occurrences) {
      const one = instance.event;
      const startAt = instance.start.getTime();
      const identity = event.rrule ? (one.recurrenceid ?? instance.start).toISOString() : '';
      meetings.push({
        externalId: `${event.uid}:${identity}`,
        title: content(one.summary) || '未命名会议',
        notes: [content(one.location), content(one.description)]
          .filter(Boolean)
          .join('\n')
          .slice(0, 10000),
        startAt,
        endAt: instance.end.getTime(),
        allDay: instance.isFullDay,
        cancelled: event.status === 'CANCELLED' || one.status === 'CANCELLED',
        remindAt: instance.isFullDay ? null : startAt - 15 * 60000,
      });
    }
  }
  return meetings;
}

import type { Meeting } from '../import-events.js';
export type FetchPort = (url: string, init?: RequestInit) => Promise<Response>;
export async function outlookAccount(
  fetcher: FetchPort,
  token: string,
  signal: AbortSignal,
): Promise<string> {
  const response = await fetcher('https://graph.microsoft.com/v1.0/me/calendar?$select=id', {
    headers: { Authorization: `Bearer ${token}`, Prefer: 'IdType="ImmutableId"' },
    signal,
    redirect: 'error',
  });
  const body = (await response.json()) as { id?: unknown };
  if (!response.ok || typeof body.id !== 'string' || !body.id) {
    throw new Error('无法读取默认日历，请检查日历权限。');
  }
  return body.id;
}
function utc(value: unknown): number {
  const date = value as { dateTime?: unknown; timeZone?: unknown };
  if (typeof date?.dateTime !== 'string' || date.timeZone !== 'UTC') {
    throw new Error('会议时区无法识别，请重新同步。');
  }
  const timestamp = Date.parse(
    /[Z+-]\d*:?\d*$/.test(date.dateTime) ? date.dateTime : `${date.dateTime}Z`,
  );
  if (!Number.isFinite(timestamp)) {
    throw new Error('会议时间无法识别。');
  }
  return timestamp;
}
function meeting(raw: Record<string, unknown>): Meeting {
  if (typeof raw.id !== 'string') {
    throw new Error('会议标识无效。');
  }
  const startAt = utc(raw.start);
  const endAt = utc(raw.end);
  if (endAt < startAt) {
    throw new Error('会议结束时间早于开始时间。');
  }
  const reminder = Number(raw.reminderMinutesBeforeStart);
  return {
    externalId: raw.id,
    title: String(raw.subject || '未命名会议').slice(0, 500),
    notes: String(raw.bodyPreview ?? '').slice(0, 10000),
    startAt,
    endAt,
    allDay: raw.isAllDay === true,
    cancelled: raw.isCancelled === true,
    remindAt:
      raw.isReminderOn === true && Number.isFinite(reminder) && reminder >= 0
        ? startAt - reminder * 60000
        : null,
  };
}
export async function outlookEvents(
  fetcher: FetchPort,
  token: string,
  from: number,
  to: number,
  signal: AbortSignal,
): Promise<Meeting[]> {
  let next: string | undefined =
    `https://graph.microsoft.com/v1.0/me/calendarView?startDateTime=${new Date(from).toISOString()}&endDateTime=${new Date(to).toISOString()}&$top=1000`;
  const events = new Map<string, Meeting>();
  const seen = new Set<string>();
  while (next) {
    const url = new URL(next);
    if (
      url.origin !== 'https://graph.microsoft.com' ||
      !url.pathname.startsWith('/v1.0/me/calendarView') ||
      url.username ||
      url.password ||
      seen.has(next) ||
      seen.size >= 100
    ) {
      throw new Error('日历分页地址无效或会议数量超出同步上限。');
    }
    seen.add(next);
    const response = await fetcher(next, {
      headers: {
        Authorization: `Bearer ${token}`,
        Prefer: 'outlook.timezone="UTC", IdType="ImmutableId"',
      },
      signal,
      redirect: 'error',
    });
    if (!response.ok) {
      throw new Error('无法读取 Outlook 日历，请检查授权和网络后重试。');
    }
    const body = (await response.json()) as {
      value?: Record<string, unknown>[];
      '@odata.nextLink'?: string;
    };
    if (!Array.isArray(body.value)) {
      throw new Error('日历响应格式无效。');
    }
    for (const raw of body.value) {
      const item = meeting(raw);
      events.set(item.externalId, item);
    }
    next = body['@odata.nextLink'];
    signal.throwIfAborted();
  }
  return [...events.values()];
}

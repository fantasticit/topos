import { expect, it } from 'vitest';
import { invitations } from '@/node/mail/invitations.js';
const from = Date.UTC(2026, 8, 1);
const to = Date.UTC(2026, 10, 1);
const body = (sequence: number, extra = '', start = '20260929T080000Z') =>
  `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nMETHOD:REQUEST\r\nBEGIN:VEVENT\r\nUID:meeting-1\r\nSEQUENCE:${sequence}\r\nDTSTAMP:20260901T000000Z\r\nDTSTART:${start}\r\nDTEND:20260929T100000Z\r\nSUMMARY:会议\r\n${extra}\r\nEND:VEVENT\r\nEND:VCALENDAR`;
it('保留最新邀请版本，重放旧邮件不回退改期', async () => {
  const first = await invitations([], [body(1)], from, to);
  const newer = await invitations(first.records, [body(2, '', '20260929T090000Z')], from, to);
  const replay = await invitations(newer.records, [body(1)], from, to);
  expect(replay.meetings).toHaveLength(1);
  expect(replay.meetings[0]?.startAt).toBe(Date.UTC(2026, 8, 29, 9));
  expect(replay.meetings[0]?.externalId).toBe(first.meetings[0]?.externalId);
});
it('展开重复会议并应用排除日期', async () => {
  const result = await invitations(
    [],
    [body(1, 'RRULE:FREQ=DAILY;COUNT=3\r\nEXDATE:20260930T080000Z')],
    from,
    to,
  );
  expect(result.meetings.map((one) => one.startAt)).toEqual([
    Date.UTC(2026, 8, 29, 8),
    Date.UTC(2026, 9, 1, 8),
  ]);
});
it('单次会议提前改期按原实例身份更新而不保留旧时间', async () => {
  const master = body(1, 'RRULE:FREQ=DAILY;COUNT=2');
  const changed = body(2, 'RECURRENCE-ID:20260930T080000Z', '20260930T060000Z').replace(
    'DTEND:20260929T100000Z',
    'DTEND:20260930T070000Z',
  );
  const result = await invitations([], [master, changed], from, to);
  expect(result.meetings.map((one) => one.startAt)).toEqual([
    Date.UTC(2026, 8, 29, 8),
    Date.UTC(2026, 8, 30, 6),
  ]);
  expect(result.meetings[1]?.externalId).toBe('meeting-1:2026-09-30T08:00:00.000Z');
});
it('取消会议保留取消事实，拒绝过高频率的邀请', async () => {
  const first = await invitations([], [body(1)], from, to);
  const result = await invitations(first.records, [body(2, 'STATUS:CANCELLED')], from, to);
  expect(result.meetings).toHaveLength(1);
  expect(result.meetings[0]?.cancelled).toBe(true);
  await expect(invitations([], [body(3, 'RRULE:FREQ=SECONDLY')], from, to)).rejects.toThrow();
});

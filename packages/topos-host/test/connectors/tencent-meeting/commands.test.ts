import { expect, it } from 'vitest';
import { meetingArgs } from '@/connectors/tencent-meeting/commands.js';

it('创建会议保留显式 false 和文本参数，拒绝未登记的命令与标志', () => {
  expect(
    meetingArgs('meeting_create', {
      subject: '$(whoami)',
      start: '2026-09-10T10:00+08:00',
      end: '2026-09-10T11:00+08:00',
      'waiting-room': false,
    }),
  ).toEqual([
    'meeting',
    'create',
    '--subject=$(whoami)',
    '--start=2026-09-10T10:00+08:00',
    '--end=2026-09-10T11:00+08:00',
    '--waiting-room=false',
    '--format=json',
  ]);
  expect(() => meetingArgs('auth_login', {})).toThrow();
  expect(() => meetingArgs('meeting_list', { output: '/tmp/private' })).toThrow();
  expect(() => meetingArgs('meeting_create', { subject: 'x' })).toThrow();
  expect(() => meetingArgs('meeting_list', { 'page-size': '20' })).toThrow();
});
it('更新会议不接受缺少配套策略的邀请人参数，成员修改走独立工具', () => {
  expect(() => meetingArgs('meeting_update', { 'meeting-id': 'm1', invitees: 'user-1' })).toThrow();
  expect(meetingArgs('meeting_invitees-add', { 'meeting-id': 'm1', invitees: 'user-1' })).toEqual([
    'meeting',
    'invitees-add',
    '--meeting-id=m1',
    '--invitees=user-1',
    '--format=json',
  ]);
});

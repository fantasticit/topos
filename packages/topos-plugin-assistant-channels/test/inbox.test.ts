import { expect, it } from 'vitest';
import { acceptMessage } from '@/inbox.js';

it('只接收允许身份的消息，并按来源消息标识去重', () => {
  const connection = { id: 'c1', allowedSenders: ['u1'], allowedGroups: [], receive: true };
  const message = { id: 'm1', sender: 'u1', conversation: 'u1', text: '任务', group: false };
  expect(acceptMessage(connection, message, [])).toBe(true);
  expect(acceptMessage(connection, message, ['m1'])).toBe(false);
  expect(acceptMessage(connection, { ...message, sender: 'u2' }, [])).toBe(false);
});

it('群消息同时校验成员、群及提及标记', () => {
  const connection = { allowedSenders: ['u1'], allowedGroups: ['g1'], receive: true };
  const message = { id: 'm1', sender: 'u1', conversation: 'g1', text: '任务', group: true };
  expect(acceptMessage(connection, message, [])).toBe(false);
  expect(acceptMessage(connection, { ...message, mentioned: true }, [])).toBe(true);
  expect(acceptMessage(connection, { ...message, mentioned: true, conversation: 'g2' }, [])).toBe(
    false,
  );
});

it('接受只有附件的消息', () => {
  expect(
    acceptMessage(
      { receive: true, allowedSenders: ['u1'], allowedGroups: [] },
      {
        id: 'm1',
        sender: 'u1',
        conversation: 'u1',
        text: '',
        group: false,
        attachments: [{ locator: 'blob:1', mediaType: 'image/png', bytes: 3 }],
      },
      [],
    ),
  ).toBe(true);
});

it('接受正文为空、只带系统说明的消息', () => {
  expect(
    acceptMessage(
      { receive: true, allowedSenders: ['u1'], allowedGroups: [] },
      {
        id: 'm1',
        sender: 'u1',
        conversation: 'u1',
        text: '',
        group: false,
        systemNote: '（系统说明：附件未下载成功）',
      },
      [],
    ),
  ).toBe(true);
});

it('成员和群名单各自独立放行，群名单有值时仍要求提及', () => {
  const open = { allowedSenders: [], allowedGroups: [], receive: true };
  const message = { id: 'm1', sender: 'u1', conversation: 'g1', text: '任务', group: true };
  expect(acceptMessage(open, message, [])).toBe(true);
  expect(acceptMessage({ ...open, receive: false }, message, [])).toBe(false);
  expect(acceptMessage({ ...open, allowedSenders: ['u2'] }, message, [])).toBe(false);
  expect(acceptMessage({ ...open, allowedGroups: ['g1'] }, message, [])).toBe(false);
  expect(
    acceptMessage({ ...open, allowedGroups: ['g1'] }, { ...message, mentioned: true }, []),
  ).toBe(true);
});

import { expect, it } from 'vitest';
import { acceptMessage } from '@/inbox.js';
import { allowedTarget } from '@/engine-records.js';
import type { Connection, Binding } from '@/types.js';
it('显式白名单连接在名单为空时拒绝，排队后撤权也拒绝发送与派发', () => {
  const connection = {
    receive: true,
    requireAllowlist: true,
    allowedSenders: [],
    allowedGroups: [],
  } as unknown as Connection;
  const message = { id: 'm', sender: 's', conversation: 'c', text: 'body', group: false };
  expect(acceptMessage(connection, message, [])).toBe(false);
  connection.allowedSenders = ['s'];
  expect(acceptMessage(connection, message, [])).toBe(true);
  expect(acceptMessage(connection, { ...message, group: true, mentioned: true }, [])).toBe(false);
  connection.allowedGroups = ['c'];
  expect(acceptMessage(connection, { ...message, group: true, mentioned: true }, [])).toBe(true);
  const binding = { sender: 's', conversation: 'c', group: true } as Binding;
  connection.allowedSenders = [];
  expect(allowedTarget(connection, binding)).toBe(false);
});

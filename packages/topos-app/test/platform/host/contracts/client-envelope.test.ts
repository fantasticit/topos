import { expect, it } from 'vitest';
import { parseClientEnvelope } from '@/platform/host/contracts/client-envelope.js';

it('新旧插件资产目录主题和外部监控通知可以同时解码，保留各自作用域', () => {
  for (const change of ['user-skills', 'assets']) {
    expect(parseClientEnvelope({ type: 'catalog', change })).toEqual({ type: 'catalog', change });
  }
  expect(
    parseClientEnvelope({ type: 'external-monitor', workspaceId: 'w', epoch: 'host', version: 3 }),
  ).toEqual({ type: 'external-monitor', workspaceId: 'w', epoch: 'host', version: 3 });
  expect(
    parseClientEnvelope({ type: 'external-monitor', workspaceId: 'w', epoch: 'host', version: -1 }),
  ).toBeUndefined();
});

it.each([undefined, '', 42])('拒绝无效的插件资产目录主题 %j', (change) => {
  expect(parseClientEnvelope({ type: 'catalog', change })).toBeUndefined();
});

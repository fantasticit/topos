import { expect, it } from 'vitest';
import { parseClientEnvelope } from '@/platform/host/contracts/client-envelope.js';

it('插件资产目录通知仍走中性信封，专用监控信封不再进入 App 协议', () => {
  for (const change of ['user-skills', 'assets']) {
    expect(parseClientEnvelope({ type: 'catalog', change })).toEqual({ type: 'catalog', change });
  }
  expect(
    parseClientEnvelope({ type: 'external-monitor', workspaceId: 'w', epoch: 'host', version: 3 }),
  ).toBeUndefined();
});

it.each([undefined, '', 42])('拒绝无效的插件资产目录主题 %j', (change) => {
  expect(parseClientEnvelope({ type: 'catalog', change })).toBeUndefined();
});

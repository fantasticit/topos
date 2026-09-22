import { expect, it } from 'vitest';
import { parseClientEnvelope } from '@/platform/host/contracts/client-envelope.js';

it('技能目录通知和外部监控通知可以同时解码，保留各自作用域', () => {
  expect(parseClientEnvelope({ type: 'catalog', change: 'user-skills' })).toEqual({
    type: 'catalog',
    change: 'user-skills',
  });
  expect(
    parseClientEnvelope({ type: 'external-monitor', workspaceId: 'w', epoch: 'host', version: 3 }),
  ).toEqual({ type: 'external-monitor', workspaceId: 'w', epoch: 'host', version: 3 });
  expect(
    parseClientEnvelope({ type: 'external-monitor', workspaceId: 'w', epoch: 'host', version: -1 }),
  ).toBeUndefined();
});

import type { PluginRegistrar } from '@topos/plugin-node-api';
import { describe, expect, it, vi } from 'vitest';

import plugin from '@/plugin.js';

describe('企业微信消息通道提供方入口', () => {
  it('向助理消息通道插槽注册提供方', async () => {
    const register = vi.fn();
    await plugin.activate({ register } as unknown as PluginRegistrar);

    expect(register.mock.calls.map((call) => call.slice(0, 2))).toEqual([
      ['connection', 'connection'],
      ['consumed-slot', '@topos/plugin-assistant-channels.connectors'],
    ]);
  });
});

it('通用连接实现从真实入口注册并可执行，不注册插件连接 controls', async () => {
  const register = vi.fn();
  await plugin.activate({ register } as unknown as PluginRegistrar);
  const rows = register.mock.calls.filter((one) => one[0] === 'connection');
  expect(rows).toHaveLength(1);
  const connection = rows[0]![2];
  for (const operation of ['status', 'connect', 'disconnect']) {
    expect(await connection[operation]({ home: '/tmp' }, {})).toMatchObject({
      state: 'unavailable',
    });
  }
  expect(
    register.mock.calls.filter(
      (one) => one[0] === 'control' && String(one[1]).startsWith('connection.'),
    ),
  ).toHaveLength(0);
});

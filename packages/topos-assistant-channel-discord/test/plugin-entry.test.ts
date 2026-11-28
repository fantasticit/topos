import type { PluginRegistrar } from '@topos/plugin-node-api';
import { expect, it, vi } from 'vitest';
import plugin from '@/plugin.js';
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

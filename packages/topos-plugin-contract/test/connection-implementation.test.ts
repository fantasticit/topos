import { expect, it, vi } from 'vitest';
import {
  defineConnection,
  isConnectionContribution,
  CONNECTION_CONTRIBUTION_KIND,
  CONNECTION_CONTRIBUTION_ID,
} from '@/connection-implementation.js';
it('通用实现按契约固定贡献注册，不需要插件控制方法标识', async () => {
  const implementation = defineConnection({
    status: vi.fn(async () => ({ state: 'disconnected' as const })),
    connect: vi.fn(async () => ({ state: 'connected' as const })),
    disconnect: vi.fn(async () => ({ state: 'disconnected' as const })),
  });
  const register = vi.fn(() => 'handle');
  expect(implementation.register({ register })).toBe('handle');
  expect(register).toHaveBeenCalledWith(
    CONNECTION_CONTRIBUTION_KIND,
    CONNECTION_CONTRIBUTION_ID,
    implementation,
  );
  expect(isConnectionContribution(implementation)).toBe(true);
  expect(Object.isFrozen(implementation)).toBe(true);
});
it('注册辅助与调用期都拒绝缺失方法或错误契约标记', () => {
  expect(() =>
    defineConnection({ status: async () => ({ state: 'connected' }) } as never),
  ).toThrow();
  expect(
    isConnectionContribution({ api: 'unknown', status() {}, connect() {}, disconnect() {} }),
  ).toBe(false);
  expect(
    isConnectionContribution({
      api: 'topos.connection.v1',
      status() {},
      connect: true,
      disconnect() {},
    }),
  ).toBe(false);
});

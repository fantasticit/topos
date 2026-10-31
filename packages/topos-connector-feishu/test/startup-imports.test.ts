import { expect, it, vi } from 'vitest';

// 每次启动都要载入全部插件，这些包只在用到时才载入（Windows 上单个就要几秒）。
vi.mock('@larksuiteoapi/node-sdk', () => {
  throw new Error('启动路径不许载入 @larksuiteoapi/node-sdk');
});
vi.mock('tar', () => {
  throw new Error('启动路径不许载入 tar');
});
vi.mock('fflate', () => {
  throw new Error('启动路径不许载入 fflate');
});

// 要导入整个插件，覆盖率插桩加高负载下远超缺省的 5 秒。
it('载入插件入口不会带上重型依赖', { timeout: 60_000 }, async () => {
  await expect(import('@/plugin.js')).resolves.toHaveProperty('default.activate');
});

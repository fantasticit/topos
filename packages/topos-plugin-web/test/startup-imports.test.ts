import { expect, it, vi } from 'vitest';

// 每次启动都要载入全部插件，这些包只在用到时才载入（Windows 上单个就要几秒）。
vi.mock('undici', () => {
  throw new Error('启动路径不许载入 undici');
});
vi.mock('turndown', () => {
  throw new Error('启动路径不许载入 turndown');
});
vi.mock('@mixmark-io/domino', () => {
  throw new Error('启动路径不许载入 @mixmark-io/domino');
});
vi.mock('@joplin/turndown-plugin-gfm', () => {
  throw new Error('启动路径不许载入 @joplin/turndown-plugin-gfm');
});

// 要导入整个插件，覆盖率插桩加高负载下远超缺省的 5 秒。
it('载入插件入口不会带上重型依赖', { timeout: 60_000 }, async () => {
  await expect(import('@/plugin.js')).resolves.toHaveProperty('default.activate');
});

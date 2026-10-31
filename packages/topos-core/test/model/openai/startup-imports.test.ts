import { expect, it, vi } from 'vitest';

// 后台服务与每个用到内核的插件都要载入本包，SDK 只在第一次调用模型时才载入。
vi.mock('openai', () => {
  throw new Error('启动路径不许载入 openai');
});

// 要导入整个内核，覆盖率插桩加高负载下远超缺省的 5 秒。
it('载入内核入口不会带上模型 SDK', { timeout: 60_000 }, async () => {
  await expect(import('@/index.js')).resolves.toHaveProperty('createOpenAITransport');
});

import react from '@vitejs/plugin-react';
import type { UserConfig as ViteConfig } from 'vite';
import type { UserConfig as VitestConfig } from 'vitest/config';

// 别名表住在单独一份文件里，理由与机检见 `vitest.alias.ts` 的注释。
import { TEST_ALIAS } from './vitest.alias.js';

export default {
  plugins: [react()],
  resolve: {
    dedupe: ['react', 'react-dom', 'antd'],
    alias: { ...TEST_ALIAS },
  },
  test: {
    globals: false,
    environment: 'jsdom',
    setupFiles: ['./test/setup.ts'],
    include: ['test/**/*.test.ts', 'test/**/*.test.tsx'],
    exclude: ['test/**/*.browser.test.ts'],
    /*
     * Windows 会把可用逻辑处理器数直接当 worker 上限；几百份 jsdom 文件并行争抢 CPU
     * 后反而把单条用户事件用例拖过超时线。四个 worker 是本机全量 1942 条用例的稳定
     * 配置，也给桌面包并行门禁留出构建资源。
     */
    maxWorkers: 4,
    minWorkers: 4,
    /*
     * **默认的 5 秒对这一档来说太紧了。**
     *
     * 这个包的用例大多渲染整个 `App` 并驱动真实的用户事件（`userEvent.type` 是逐字
     * 敲的，每一下都触发一次整树重渲）。单独跑时最慢的一条约 3 秒，而根目录的
     * `pnpm test` 是**六个包并行**——同一条在负载下要跑 4.9 秒，就贴在 5 秒线上。
     *
     * 后果不是"偶尔红一下"：本仓没有 CI，本地钩子是唯一的门禁，而一个时红时绿的
     * 门禁等于没有门禁——人会开始习惯性重跑，直到某天真的红了也照样重跑。
     *
     * 抬到 20 秒**不是把超时当摆设**：真卡死的用例照样会红，只是晚 15 秒。它换来的是
     * "红了就是真的有问题"。要治本得让这些用例别每条都拉起整个 `App`，那是另一件事。
     */
    testTimeout: 20_000,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html', 'lcov'],
      include: ['src/**/*.{ts,tsx}'],
      exclude: [
        'dist/**',
        'test/**',
        '**/*.config.ts',
        '**/*.d.ts',
        '**/.eslintrc.cjs',
        'src/main.tsx',
        'src/index.ts',
      ],
      // 棘轮：本轮界面重设计后的全量基线是 91.42 / 86.49 / 87.06，门槛保留必要冗余。
      // 只允许上调，不允许为了让新代码过关而下调。
    },
  },
} satisfies ViteConfig & Pick<VitestConfig, 'test'>;

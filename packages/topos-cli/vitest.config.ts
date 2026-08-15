import path from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: { '@': path.resolve(__dirname, 'src') },
  },
  esbuild: { jsx: 'automatic' },
  test: {
    globals: false,
    environment: 'node',
    include: ['test/**/*.test.ts', 'test/**/*.test.tsx'],
    /**
     * 对真端点的冒烟**不进默认套件**（`vitest.live.config.ts` 专门跑它）。
     *
     * 它要花钱、要联网，而端点会不可达。混进来的下场是可预见的：迟早有人为了让
     * CI 变绿给它加一个"连不上就当过"的分支，从此它永远绿，也永远什么都没验证。
     */
    exclude: ['node_modules/**', 'dist/**', 'test/live/**'],
    // 跨进程集成测试要 spawn 子进程并等它启动，比纯内存用例慢一个量级。
    testTimeout: 30_000,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html', 'lcov'],
      exclude: [
        'dist/**',
        'bin/**',
        'test/**',
        '**/*.config.ts',
        '**/*.d.ts',
        '**/.eslintrc.cjs',
        // 进程入口：它的职责就是把 argv 交给命令层并 process.exit，
        // 在单测里跑它等于在测 Node 自己。命令面的验收在 tasks 第 5 节。
        'src/cli.ts',
      ],
      // 与 @topos/core 同一档棘轮。只允许上调，不允许为了让新代码过关而下调。
      thresholds: { statements: 95, branches: 90, functions: 95, lines: 95 },
    },
  },
});

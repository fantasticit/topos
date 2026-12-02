import path from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    /*
     * **`@topos/core` 指到它的 `src`，不是 `dist`**（与 `@topos/doctor` 同一条，
     * 那边写了长的理由）：指到产物的话，core 的 `src` 改坏了本包的用例还是全绿，
     * 整个测试面可以建立在一个过期的构建上，而本仓没有 CI。
     *
     * **子路径必须排在前面**：别名按「完全相等或前缀 + `/`」匹配，`@topos/core`
     * 会把 `@topos/core/protocol` 一并吃掉。
     */
    alias: {
      '@topos/core/plugin-control': path.resolve(__dirname, '../topos-core/src/plugin/control.ts'),
      '@topos/ui': path.resolve(__dirname, '../topos-ui/src'),
      '@topos/plugin-ui-api': path.resolve(__dirname, '../topos-plugin-ui-api/src/index.ts'),
      '@topos/plugin-contract': path.resolve(__dirname, '../topos-plugin-contract/src/index.ts'),
      '@test': path.resolve(__dirname, 'test'),
      '@topos/core/protocol': path.resolve(__dirname, '../topos-core/src/protocol/index.ts'),
      '@topos/core/extension': path.resolve(__dirname, '../topos-core/src/extension/index.ts'),
      '@topos/core/tool-guard': path.resolve(__dirname, '../topos-core/src/tools/guard.ts'),
      '@topos/core/testing': path.resolve(__dirname, '../topos-core/src/testing/index.ts'),
      '@topos/core': path.resolve(__dirname, '../topos-core/src/index.ts'),
      '@topos/plugin-node-api': path.resolve(__dirname, '../topos-plugin-node-api/src/index.ts'),
      '@': path.resolve(__dirname, 'src'),
    },
  },
  test: {
    globals: false,
    environment: 'node',
    environmentMatchGlobs: [['test/surface/**/*.test.tsx', 'jsdom']],
    setupFiles: ['./test/surface/setup.ts'],
    include: ['test/**/*.test.{ts,tsx}'],
    testTimeout: 30_000,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html', 'lcov'],
      exclude: [
        // core 的源码经别名进来了，但它不是本包该测的代码——算进来只会让尺子说假话。
        '../topos-core/**',
        'dist/**',
        'test/**',
        '**/*.config.ts',
        '**/*.d.ts',
        '**/.eslintrc.cjs',
        /*
         * **桶文件**：只有 `export ... from`，一行可执行代码都没有，而 v8 会把它
         * 算成一个 0/0 的文件，把函数覆盖率整体拖下来。与 `@topos/doctor` 排掉
         * 自己那两个桶是同一条理由。
         */
        'src/index.ts',
      ],
      // 棘轮下限：设在当前基线下方留少量冗余。只允许上调。
    },
  },
});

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
      '@topos/ui': path.resolve(__dirname, '../topos-ui/src'),
      '@topos/plugin-node-api': path.resolve(__dirname, '../topos-plugin-node-api/src/index.ts'),
      '@topos/plugin-automation/node': path.resolve(__dirname, './src/node/index.ts'),
      '@topos/plugin-automation': path.resolve(__dirname, './src/index.ts'),
      '@topos/plugin-automation/browser': path.resolve(__dirname, './src/browser.ts'),
      '@topos/plugin-automation/surface': path.resolve(__dirname, './src/surface'),
      '@topos/core/plugin-control': path.resolve(__dirname, '../topos-core/src/plugin/control.ts'),
      '@topos/core/protocol': path.resolve(__dirname, '../topos-core/src/protocol/index.ts'),
      '@topos/core/extension': path.resolve(__dirname, '../topos-core/src/extension/index.ts'),
      '@topos/core/health': path.resolve(__dirname, '../topos-core/src/health/index.ts'),
      '@topos/core/testing': path.resolve(__dirname, '../topos-core/src/testing/index.ts'),
      '@topos/core': path.resolve(__dirname, '../topos-core/src/index.ts'),
      '@': path.resolve(__dirname, 'src'),
    },
  },
  test: {
    globals: false,
    environment: 'node',
    include: ['test/**/*.test.{ts,tsx}'],
    exclude: ['test/**/*.browser.test.ts'],
    setupFiles: ['./test/surface-setup.ts'],
    testTimeout: 30_000,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts', 'src/**/*.tsx'],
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
        'src/node/index.ts',
        // 只有类型声明；v8 把 type-only import 映成 0 行可执行覆盖会污染口径。
        'src/node/host-context.ts',
        'src/node/diagnostics/context.ts',
        // 浏览器界面有自己的纯模型用例与宿主集成用例，不混进 Node 运行时的覆盖率棘轮。
        'src/surface/**',
      ],
      // 棘轮下限：设在当前基线下方留少量冗余。只允许上调。
      thresholds: { statements: 95, branches: 90, functions: 95, lines: 95 },
    },
  },
});

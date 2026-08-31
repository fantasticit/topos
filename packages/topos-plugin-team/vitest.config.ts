import path from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  resolve: {
    /*
     * **跨包一律指到对方的 `src`，不是 `dist`**（与 `@topos/doctor` 同一条，
     * 那边写了长的理由）：指到产物的话，被依赖那一侧的 `src` 改坏了本包的用例还是
     * 全绿，整个测试面可以建立在一个过期的构建上，而本仓没有 CI。
     *
     * **子路径必须排在前面**：别名按「完全相等或前缀 + `/`」匹配，`@topos/core`
     * 会把 `@topos/core/protocol` 一并吃掉。
     */
    alias: {
      '@topos/plugin-subagent/node': path.resolve(
        __dirname,
        '../topos-plugin-subagent/src/node/index.ts',
      ),
      '@topos/plugin-skill': path.resolve(__dirname, '../topos-plugin-skill/src/index.ts'),
      '@topos/core/tool-guard': path.resolve(__dirname, '../topos-core/src/tools/guard.ts'),
      '@topos/plugin-subagent/ui': path.resolve(
        __dirname,
        '../topos-plugin-subagent/src/ui/index.tsx',
      ),
      '@topos/plugin-work/ui': path.resolve(__dirname, '../topos-plugin-work/src/ui/index.tsx'),
      '@topos/ui-extension/antd': path.resolve(__dirname, '../topos-ui-extension/src/antd.ts'),
      '@topos/ui-extension/react': path.resolve(__dirname, '../topos-ui-extension/src/react.ts'),
      '@topos/ui-extension': path.resolve(__dirname, '../topos-ui-extension/src/index.ts'),
      '@topos/core/protocol': path.resolve(__dirname, '../topos-core/src/protocol/index.ts'),
      '@topos/core/extension': path.resolve(__dirname, '../topos-core/src/extension/index.ts'),
      '@topos/core/observability': path.resolve(
        __dirname,
        '../topos-core/src/observability/index.ts',
      ),
      '@topos/core': path.resolve(__dirname, '../topos-core/src/index.ts'),
      '@topos/plugin-work/node': path.resolve(__dirname, '../topos-plugin-work/src/node/index.ts'),
      '@topos/plugin-work': path.resolve(__dirname, '../topos-plugin-work/src/index.ts'),
      '@topos/plugin-subagent': path.resolve(__dirname, '../topos-plugin-subagent/src/index.ts'),
      '@': path.resolve(__dirname, 'src'),
      /*
       * **仅供用例**：core 的包内路径。
       *
       * 搬过来的用例要真的存储、真的会话日志、真的事件总线才立得住
       * （`createLocalEventStore` / `openSessionLog` / `createRegistry`），而这些
       * **刻意不在 `@topos/core` 的公开面上**——"运行时入口不导出具体工厂"是那边的
       * 一道闸，不该为了让用例好写而松掉。于是用例走这条别名直接引包内路径，
       * 而 `src/` 一个字节都不许用它（`test/package/public-surface.test.ts` 钉住这条）。
       */
      '@core': path.resolve(__dirname, '../topos-core/src'),
    },
  },
  test: {
    globals: false,
    environment: 'node',
    environmentMatchGlobs: [['test/ui/**', 'jsdom']],
    setupFiles: ['./test/ui/setup.ts'],
    include: ['test/**/*.test.ts', 'test/**/*.test.tsx'],
    testTimeout: 30_000,
    coverage: {
      include: ['src/**/*.{ts,tsx}'],
      provider: 'v8',
      reporter: ['text', 'html', 'lcov'],
      exclude: [
        // 别的包的源码经别名进来了，但它不是本包该测的代码——算进来只会让尺子说假话。
        '../topos-core/**',
        '../topos-plugin-work/**',
        '../topos-plugin-subagent/**',
        'dist/**',
        'test/**',
        '**/*.config.ts',
        '**/*.d.ts',
        '**/.eslintrc.cjs',
        // **桶文件**：只有 `export ... from`，一行可执行代码都没有，而 v8 会把它
        // 算成一个 0/0 的文件，把函数覆盖率整体拖下来。
        'src/index.ts',
        'src/node/index.ts',
      ],
      // 棘轮下限：设在当前基线下方留少量冗余。只允许上调。
      thresholds: { statements: 90, branches: 87, functions: 89, lines: 90 },
    },
  },
});

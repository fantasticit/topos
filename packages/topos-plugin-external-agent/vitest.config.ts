import path from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      '@topos/ui': path.resolve(__dirname, '../topos-ui/src'),
      '@topos/core/plugin-control': path.resolve(__dirname, '../topos-core/src/plugin/control.ts'),
      '@topos/core/observability': path.resolve(
        __dirname,
        '../topos-core/src/observability/index.ts',
      ),
      '@topos/core/extension': path.resolve(__dirname, '../topos-core/src/extension/index.ts'),
      '@topos/plugin-node-api/node': path.resolve(
        __dirname,
        '../topos-plugin-node-api/src/node/index.ts',
      ),
      '@topos/plugin-node-api': path.resolve(__dirname, '../topos-plugin-node-api/src/index.ts'),
      '@topos/plugin-work': path.resolve(__dirname, '../topos-plugin-work/src/index.ts'),
      '@topos/plugin-ui-api': path.resolve(__dirname, '../topos-plugin-ui-api/src/index.ts'),
      '@test': path.resolve(__dirname, 'test'),
      '@topos/core/protocol': path.resolve(__dirname, '../topos-core/src/protocol/index.ts'),
      '@topos/core': path.resolve(__dirname, '../topos-core/src/index.ts'),
      '@': path.resolve(__dirname, 'src'),
    },
  },
  test: {
    environment: 'node',
    // 随迁入本插件的界面用例跑在 jsdom 里（与它们在桌面应用里时同一环境）。
    environmentMatchGlobs: [['test/surface/**', 'jsdom']],
    include: ['test/**/*.test.ts', 'test/**/*.test.tsx'],
    exclude: ['test/**/*.browser.test.ts'],
    setupFiles: ['./test/surface-setup.ts'],
    testTimeout: 30_000,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html', 'lcov'],
      /*
       * 排除的只有「没有行为可测」的那几类：跨包源码、构建产物、测试自身、
       * 配置文件（`*.config.ts` 与包根的 `.eslintrc.cjs` 是同一类——供工具读取的
       * 静态配置对象，且不随包发布，`package.json` 的 `files` 只列 dist 与 prompts），
       * 以及纯 re-export 的包入口 `src/index.ts`。
       * `src/node/index.ts` **不在此列**：它是 `./node` 这个对外入口，由
       * `test/node/index.test.ts` 逐项钉住。
       */
      exclude: [
        '../topos-core/**',
        'dist/**',
        'test/**',
        '**/*.config.ts',
        '.eslintrc.cjs',
        'src/index.ts',
        // 浏览器界面有自己的组件用例与宿主集成用例，不混进 Node 运行时的覆盖率棘轮。
        'src/surface/**',
      ],
      thresholds: { statements: 90, branches: 85, functions: 90, lines: 90 },
    },
  },
});

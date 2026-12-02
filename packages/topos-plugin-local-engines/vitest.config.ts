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
    // 界面用例跑在 jsdom 里（与它们在桌面应用里时同一环境）。
    environmentMatchGlobs: [['test/surface/**', 'jsdom']],
    include: ['test/**/*.test.ts', 'test/**/*.test.tsx'],
    exclude: ['test/**/*.browser.test.ts'],
    setupFiles: ['./test/surface-setup.ts'],
    testTimeout: 30_000,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html', 'lcov'],
      // 排除跨包源码、构建产物、测试自身、供工具读取的静态配置，以及另有组件用例的浏览器界面。
      exclude: [
        '../topos-core/**',
        'dist/**',
        'test/**',
        '**/*.config.ts',
        '.eslintrc.cjs',
        'src/surface/**',
      ],
    },
  },
});

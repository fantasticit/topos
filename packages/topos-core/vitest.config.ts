import path from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: { '@': path.resolve(__dirname, 'src') },
  },
  test: {
    globals: false,
    environment: 'node',
    include: ['test/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html', 'lcov'],
      exclude: ['dist/**', 'test/**', '**/*.config.ts', '**/*.d.ts', '**/.eslintrc.cjs'],
      // 棘轮下限：设在当前基线下方留少量冗余，随后续阶段补测逐步上调。
      // 只允许上调，不允许为了让新代码过关而下调。
      thresholds: { statements: 95, branches: 90, functions: 95, lines: 95 },
    },
  },
});

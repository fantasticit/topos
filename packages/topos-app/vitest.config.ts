import path from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: { '@': path.resolve(__dirname, 'src') },
  },
  test: {
    globals: false,
    environment: 'jsdom',
    setupFiles: ['./test/setup.ts'],
    include: ['test/**/*.test.ts', 'test/**/*.test.tsx'],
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
      // 棘轮：本次补测后基线是 93.88 / 86.13 / 87.84，门槛设在下方留 3~4 个点冗余。
      // 只允许上调，不允许为了让新代码过关而下调。
      thresholds: { statements: 90, branches: 82, functions: 84, lines: 90 },
    },
  },
});

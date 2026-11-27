import path from 'node:path';
import { defineConfig } from 'vitest/config';

// 通过公开包入口验证依赖；运行用例前需构建受影响的依赖包。
export default defineConfig({
  resolve: { alias: { '@': path.resolve(__dirname, 'src') } },
  test: {
    setupFiles: ['./test/surface-setup.ts'],
    environment: 'node',
    include: ['test/**/*.test.{ts,tsx}'],
    testTimeout: 30000,
  },
});

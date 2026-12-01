import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
import { createRequire } from 'node:module';
import { TEST_ALIAS } from '../packages/topos-app/vitest.alias.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(root, 'packages/topos-app/package.json'));
const react = require('@vitejs/plugin-react');
// 诊断专用：消费本次检出的源码，避免依赖缺失或过期的 dist；不改包的正式配置。
export default defineConfig({
  root: path.join(root, 'packages/topos-plugin-terminal'),
  plugins: [react()],
  resolve: {
    dedupe: ['react', 'react-dom', 'antd'],
    alias: {
      ...Object.fromEntries(
        Object.entries(TEST_ALIAS).filter(([key]) => key !== '@' && key !== '@topos/core'),
      ),
      '@topos/core/plugin-control': path.join(root, 'packages/topos-core/src/plugin/control.ts'),
      '@topos/core/extension': path.join(root, 'packages/topos-core/src/extension/index.ts'),
      '@topos/core/tool-guard': path.join(root, 'packages/topos-core/src/tools/guard.ts'),
      '@topos/core/testing': path.join(root, 'packages/topos-core/src/testing/index.ts'),
      '@topos/core': path.join(root, 'packages/topos-core/src/index.ts'),
      '@topos/plugin-node-api/node': path.join(
        root,
        'packages/topos-plugin-node-api/src/node/index.ts',
      ),
      '@topos/plugin-node-api': path.join(root, 'packages/topos-plugin-node-api/src/index.ts'),
      '@': path.join(root, 'packages/topos-plugin-terminal/src'),
    },
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./test/surface-setup.ts'],
    include: [
      'test/surface/r35-interrupted-close.test.tsx',
      'test/r35-close.test.ts',
      'test/control.test.ts',
      'test/interactive-pty.test.ts',
    ],
    testTimeout: 30000,
  },
});

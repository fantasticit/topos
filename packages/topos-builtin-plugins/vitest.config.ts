import path from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      '@topos/plugin-team/node': path.resolve(__dirname, '../topos-plugin-team/src/node/index.ts'),
      '@topos/plugin-subagent/node': path.resolve(
        __dirname,
        '../topos-plugin-subagent/src/node/index.ts',
      ),
      '@topos/plugin-subagent': path.resolve(__dirname, '../topos-plugin-subagent/src/index.ts'),
      '@topos/plugin-workflow/node': path.resolve(
        __dirname,
        '../topos-plugin-workflow/src/node/index.ts',
      ),
      '@topos/plugin-work/ui': path.resolve(__dirname, '../topos-plugin-work/src/ui/index.tsx'),
      '@topos/plugin-work': path.resolve(__dirname, '../topos-plugin-work/src/index.ts'),
      '@topos/core/tool-guard': path.resolve(__dirname, '../topos-core/src/tools/guard.ts'),
      '@topos/core/plugin-commands': path.resolve(
        __dirname,
        '../topos-core/src/plugin/commands.ts',
      ),
      '@topos/plugin-automation/ui': path.resolve(
        __dirname,
        '../topos-plugin-automation/src/ui/index.tsx',
      ),
      '@topos/plugin-automation/node': path.resolve(
        __dirname,
        '../topos-plugin-automation/src/node/index.ts',
      ),
      '@topos/plugin-memory/node': path.resolve(
        __dirname,
        '../topos-plugin-memory/src/node/index.ts',
      ),
      ...Object.fromEntries(
        [
          'app-theme',
          'genui',
          'artifact',
          'skill',
          'mcp',
          'context',
          'wiki',
          'image-understanding',
          'image-generation',
        ].map((name) => [
          `@topos/plugin-${name}`,
          path.resolve(__dirname, `../topos-plugin-${name}/src/index.ts`),
        ]),
      ),
      '@topos/core/extension': path.resolve(__dirname, '../topos-core/src/extension/index.ts'),
      '@topos/core/health': path.resolve(__dirname, '../topos-core/src/health/index.ts'),
      '@topos/core/protocol': path.resolve(__dirname, '../topos-core/src/protocol/index.ts'),
      '@topos/core': path.resolve(__dirname, '../topos-core/src/index.ts'),
      '@topos/ui-extension/antd': path.resolve(__dirname, '../topos-ui-extension/src/antd.ts'),
      '@topos/ui-extension/react': path.resolve(__dirname, '../topos-ui-extension/src/react.ts'),
      '@topos/ui-extension': path.resolve(__dirname, '../topos-ui-extension/src/index.ts'),
      '@': path.resolve(__dirname, 'src'),
    },
  },
  test: {
    globals: false,
    environment: 'node',
    include: ['test/**/*.test.ts'],
  },
});

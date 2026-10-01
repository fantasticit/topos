import path from 'node:path';

import { defineConfig, type UserConfig } from 'vitest/config';

import hostConfig from '../topos-host/vitest.config.js';

const inherited = hostConfig as UserConfig;
const inheritedAliases = inherited.resolve?.alias as Readonly<Record<string, string>>;

export default defineConfig({
  ...inherited,
  resolve: {
    ...inherited.resolve,
    alias: Object.fromEntries(
      Object.entries({
        'proper-lockfile': path.resolve(
          __dirname,
          '../topos-plugin-automation/node_modules/proper-lockfile',
        ),
        '@topos/core/plugin-control': path.resolve(
          __dirname,
          '../topos-core/src/plugin/control.ts',
        ),
        '@topos/plugin-automation/node/cli-command': path.resolve(
          __dirname,
          '../topos-plugin-automation/src/node/cli-command.ts',
        ),
        '@topos/plugin-automation/node/cli-format': path.resolve(
          __dirname,
          '../topos-plugin-automation/src/node/cli-format.ts',
        ),
        '@topos/plugin-automation/node/cli-hints': path.resolve(
          __dirname,
          '../topos-plugin-automation/src/node/cli-hints.ts',
        ),
        '@topos/core/extension': path.resolve(__dirname, '../topos-core/src/extension/index.ts'),
        '@topos/core': path.resolve(__dirname, '../topos-core/src/index.ts'),
        '@topos/plugin-contract': path.resolve(__dirname, '../topos-plugin-contract/src/index.ts'),
        '@topos/plugin-node-api': path.resolve(__dirname, '../topos-plugin-node-api/src/index.ts'),
        '@topos/plugin-runtime': path.resolve(__dirname, '../topos-plugin-runtime/src/index.ts'),
        '@topos/plugin-app-theme': path.resolve(
          __dirname,
          '../topos-plugin-app-theme/src/index.ts',
        ),
        '@topos/plugin-app-theme/plugin': path.resolve(
          __dirname,
          '../topos-plugin-app-theme/src/plugin.ts',
        ),
        '@topos/plugin-skill/plugin': path.resolve(
          __dirname,
          '../topos-plugin-skill/src/plugin.ts',
        ),
        '@topos/plugin-skill': path.resolve(__dirname, '../topos-plugin-skill/src/index.ts'),
        '@topos/plugin-work/plugin': path.resolve(__dirname, '../topos-plugin-work/src/plugin.ts'),
        '@topos/plugin-work': path.resolve(__dirname, '../topos-plugin-work/src/index.ts'),
        '@topos/plugin-image-understanding': path.resolve(
          __dirname,
          '../topos-plugin-image-understanding/src/index.ts',
        ),
        '@topos/plugin-image-generation': path.resolve(
          __dirname,
          '../topos-plugin-image-generation/src/index.ts',
        ),
        '@topos/plugin-wiki/image-understanding-slot': path.resolve(
          __dirname,
          '../topos-plugin-wiki/src/image-understanding-slot.ts',
        ),
        '@topos/plugin-wiki/plugin': path.resolve(__dirname, '../topos-plugin-wiki/src/plugin.ts'),
        '@topos/plugin-wiki': path.resolve(__dirname, '../topos-plugin-wiki/src/index.ts'),
        '@host-test': path.resolve(__dirname, '../topos-host/test'),
        '@cli': path.resolve(__dirname, '../topos-cli/src'),
        '@cli-test': path.resolve(__dirname, '../topos-cli/test'),
        ...inheritedAliases,
      }).sort(([left], [right]) => right.length - left.length),
    ),
  },
  test: {
    ...inherited.test,
    include: ['test/**/*.test.ts'],
    coverage: { enabled: false },
  },
});

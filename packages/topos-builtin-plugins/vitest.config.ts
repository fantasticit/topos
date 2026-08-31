import path from 'node:path';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { defineConfig } from 'vitest/config';

const require = createRequire(import.meta.url);
const packageJson = JSON.parse(
  readFileSync(new URL('./package.json', import.meta.url), 'utf8'),
) as {
  dependencies: Record<string, string>;
};
/** 只从发行目录已声明依赖的 ./ui export 找源码，不枚举仓库插件目录。 */
const uiAliases = Object.fromEntries(
  Object.keys(packageJson.dependencies).flatMap((name) => {
    const packagePath = require.resolve(`${name}/package.json`);
    const pkg = JSON.parse(readFileSync(packagePath, 'utf8')) as {
      exports?: Record<string, { import?: string }>;
    };
    const entry = pkg.exports?.['./ui']?.import;
    if (entry === undefined) {
      return [];
    }
    const base = path.resolve(
      path.dirname(packagePath),
      entry.replace('./dist/', './src/').replace(/\.js$/, ''),
    );
    const source = [`${base}.ts`, `${base}.tsx`].find((file) => existsSync(file));
    if (source === undefined) {
      throw new Error(`UI 源码入口不存在：${name}`);
    }
    return [[`${name}/ui`, source]];
  }),
);

export default defineConfig({
  resolve: {
    alias: {
      ...uiAliases,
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
      '@topos/core/observability': path.resolve(
        __dirname,
        '../topos-core/src/observability/index.ts',
      ),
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

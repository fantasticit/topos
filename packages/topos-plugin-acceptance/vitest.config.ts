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
        '@topos/plugin-assistant-channels/transport': path.resolve(
          __dirname,
          '../topos-plugin-assistant-channels/src/transport.ts',
        ),
        '@topos/plugin-assistant-channels': path.resolve(
          __dirname,
          '../topos-plugin-assistant-channels/src/index.ts',
        ),
        '@test-plugin/assistant-channels': path.resolve(
          __dirname,
          '../topos-plugin-assistant-channels/src/plugin.ts',
        ),
        '@test-plugin/calendar': path.resolve(__dirname, '../topos-plugin-calendar/src/plugin.ts'),
        '@test-plugin/document-render': path.resolve(
          __dirname,
          '../topos-plugin-document-render/src/plugin.ts',
        ),
        '@test-plugin/local-engines': path.resolve(
          __dirname,
          '../topos-plugin-local-engines/src/plugin.ts',
        ),
        '@test-plugin/companions': path.resolve(
          __dirname,
          '../topos-plugin-companions/src/plugin.ts',
        ),
        '@test-plugin/artifact': path.resolve(__dirname, '../topos-plugin-artifact/src/plugin.ts'),
        '@test-plugin/automation': path.resolve(
          __dirname,
          '../topos-plugin-automation/src/plugin.ts',
        ),
        '@test-plugin/context': path.resolve(__dirname, '../topos-plugin-context/src/plugin.ts'),
        '@topos/plugin-context': path.resolve(__dirname, '../topos-plugin-context/src/index.ts'),
        '@test-plugin/memory': path.resolve(__dirname, '../topos-plugin-memory/src/plugin.ts'),
        '@test-plugin/skill': path.resolve(__dirname, '../topos-plugin-skill/src/plugin.ts'),
        '@test-plugin/subagent': path.resolve(__dirname, '../topos-plugin-subagent/src/plugin.ts'),
        '@test-plugin/team': path.resolve(__dirname, '../topos-plugin-team/src/plugin.ts'),
        '@topos/plugin-team/browser': path.resolve(
          __dirname,
          '../topos-plugin-team/src/browser.ts',
        ),
        '@topos/plugin-team/node': path.resolve(
          __dirname,
          '../topos-plugin-team/src/node/index.ts',
        ),
        '@topos/plugin-team': path.resolve(__dirname, '../topos-plugin-team/src/index.ts'),
        '@test-plugin/work': path.resolve(__dirname, '../topos-plugin-work/src/plugin.ts'),
        '@test-plugin/workflow': path.resolve(__dirname, '../topos-plugin-workflow/src/plugin.ts'),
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
        '@topos/plugin-automation/node/diagnostics': path.resolve(
          __dirname,
          '../topos-plugin-automation/src/node/diagnostics',
        ),
        '@topos/plugin-automation/node/control': path.resolve(
          __dirname,
          '../topos-plugin-automation/src/node/control.ts',
        ),
        '@topos/plugin-automation/node/dispatch': path.resolve(
          __dirname,
          '../topos-plugin-automation/src/node/dispatch.ts',
        ),
        '@topos/plugin-automation/node/manual-run': path.resolve(
          __dirname,
          '../topos-plugin-automation/src/node/manual-run.ts',
        ),
        '@topos/plugin-automation/node/delivery': path.resolve(
          __dirname,
          '../topos-plugin-automation/src/node/delivery.ts',
        ),
        '@topos/plugin-automation/node/outcome': path.resolve(
          __dirname,
          '../topos-plugin-automation/src/node/outcome.ts',
        ),
        '@topos/plugin-automation/node/host-state': path.resolve(
          __dirname,
          '../topos-plugin-automation/src/node/host-state.ts',
        ),
        '@topos/plugin-automation/node': path.resolve(
          __dirname,
          '../topos-plugin-automation/src/node/index.ts',
        ),
        '@topos/plugin-automation': path.resolve(
          __dirname,
          '../topos-plugin-automation/src/index.ts',
        ),
        '@topos/plugin-automation/surface': path.resolve(
          __dirname,
          '../topos-plugin-automation/src/surface',
        ),
        '@topos/ui': path.resolve(__dirname, '../topos-ui/src'),
        '@topos/core/extension': path.resolve(__dirname, '../topos-core/src/extension/index.ts'),
        '@topos/core/testing': path.resolve(__dirname, '../topos-core/src/testing/index.ts'),
        '@topos/core': path.resolve(__dirname, '../topos-core/src/index.ts'),
        '@topos/plugin-contract': path.resolve(__dirname, '../topos-plugin-contract/src/index.ts'),
        '@topos/plugin-node-api/node': path.resolve(
          __dirname,
          '../topos-plugin-node-api/src/node/index.ts',
        ),
        '@topos/plugin-node-api': path.resolve(__dirname, '../topos-plugin-node-api/src/index.ts'),
        '@topos/plugin-memory/node': path.resolve(
          __dirname,
          '../topos-plugin-memory/src/node/index.ts',
        ),
        '@topos/plugin-memory': path.resolve(__dirname, '../topos-plugin-memory/src/index.ts'),
        '@topos/plugin-mcp/connectors': path.resolve(
          __dirname,
          '../topos-plugin-mcp/src/connectors/index.ts',
        ),
        '@topos/plugin-mcp': path.resolve(__dirname, '../topos-plugin-mcp/src/index.ts'),
        '@topos/plugin-runtime': path.resolve(__dirname, '../topos-plugin-runtime/src/index.ts'),
        '@topos/plugin-local-engines/node': path.resolve(
          __dirname,
          '../topos-plugin-local-engines/src/node/index.ts',
        ),
        '@topos/plugin-local-engines': path.resolve(
          __dirname,
          '../topos-plugin-local-engines/src/index.ts',
        ),
        '@topos/plugin-app-theme': path.resolve(
          __dirname,
          '../topos-plugin-app-theme/src/index.ts',
        ),
        '@topos/plugin-artifact/node': path.resolve(
          __dirname,
          '../topos-plugin-artifact/src/node/index.ts',
        ),
        '@topos/plugin-artifact/plugin': path.resolve(
          __dirname,
          '../topos-plugin-artifact/src/plugin.ts',
        ),
        '@topos/plugin-artifact': path.resolve(__dirname, '../topos-plugin-artifact/src/index.ts'),
        '@topos/app/plugin-catalog': path.resolve(
          __dirname,
          '../topos-app/src/features/capabilities/data/plugin-catalog.ts',
        ),
        '@topos/app/file-sources': path.resolve(
          __dirname,
          '../topos-app/src/features/file-sources/data/file-source-calls.ts',
        ),
        '@topos/app/file-source-model': path.resolve(
          __dirname,
          '../topos-app/src/features/file-sources/model/file-sources.ts',
        ),
        '@topos/app/mention-sources': path.resolve(
          __dirname,
          '../topos-app/src/features/mention-sources/application/use-mention-candidates.ts',
        ),
        '@topos/app/queued-item': path.resolve(
          __dirname,
          '../topos-app/src/platform/host/contracts/queued-item.ts',
        ),
        '@topos/app/holder-gate': path.resolve(
          __dirname,
          '../topos-app/src/features/conversation/model/composer/holder-gate.ts',
        ),
        '@topos/app/mention-source-model': path.resolve(
          __dirname,
          '../topos-app/src/features/mention-sources/model/mention-sources.ts',
        ),
        '@topos/app/inspector-sections-model': path.resolve(
          __dirname,
          '../topos-app/src/app/composition/inspector-sections-model.ts',
        ),
        '@topos/app/surface-port': path.resolve(
          __dirname,
          '../topos-app/src/app/routing/plugin-surface-port.ts',
        ),
        '@topos/app/surface-topics': path.resolve(
          __dirname,
          '../topos-app/src/app/routing/plugin-surface-topics.ts',
        ),
        '@topos/app/plugin-topic-client': path.resolve(
          __dirname,
          '../topos-app/src/platform/host/plugin-topic-client.ts',
        ),
        '@topos/plugin-ui-api': path.resolve(__dirname, '../topos-plugin-ui-api/src/index.ts'),
        '@topos/app/transcript': path.resolve(
          __dirname,
          '../topos-app/src/features/conversation/model/transcript/index.ts',
        ),
        '@topos/app/session-materialization': path.resolve(
          __dirname,
          '../topos-app/src/features/conversation/model/session-materialization.ts',
        ),
        '@topos/experts': path.resolve(__dirname, '../topos-experts/src/index.ts'),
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
        '@topos/plugin-work/wire': path.resolve(
          __dirname,
          '../topos-plugin-work/src/wire/index.ts',
        ),
        '@topos/plugin-work': path.resolve(__dirname, '../topos-plugin-work/src/index.ts'),
        '@topos/plugin-subagent/assignee': path.resolve(
          __dirname,
          '../topos-plugin-subagent/src/assignee.ts',
        ),
        '@topos/plugin-workflow/node': path.resolve(
          __dirname,
          '../topos-plugin-workflow/src/node/index.ts',
        ),
        '@topos/plugin-document-render': path.resolve(
          __dirname,
          '../topos-plugin-document-render/src/index.ts',
        ),
        '@topos/plugin-image-understanding': path.resolve(
          __dirname,
          '../topos-plugin-image-understanding/src/index.ts',
        ),
        '@topos/plugin-image-generation': path.resolve(
          __dirname,
          '../topos-plugin-image-generation/src/index.ts',
        ),
        '@topos/plugin-web': path.resolve(__dirname, '../topos-plugin-web/src/index.ts'),
        '@topos/plugin-wiki/image-understanding-slot': path.resolve(
          __dirname,
          '../topos-plugin-wiki/src/image-understanding-slot.ts',
        ),
        '@topos/plugin-wiki/plugin': path.resolve(__dirname, '../topos-plugin-wiki/src/plugin.ts'),
        '@topos/plugin-wiki': path.resolve(__dirname, '../topos-plugin-wiki/src/index.ts'),
        '@acceptance-test': path.resolve(__dirname, 'test'),
        '@host-test': path.resolve(__dirname, '../topos-host/test'),
        '@cli': path.resolve(__dirname, '../topos-cli/src'),
        '@cli-test': path.resolve(__dirname, '../topos-cli/test'),
        ...inheritedAliases,
        '@/assets': path.resolve(__dirname, '../topos-app/src/assets'),
        '@/app': path.resolve(__dirname, '../topos-app/src/app'),
        '@/features': path.resolve(__dirname, '../topos-app/src/features'),
        '@/platform': path.resolve(__dirname, '../topos-app/src/platform'),
        '@/shared': path.resolve(__dirname, '../topos-app/src/shared'),
      }).sort(([left], [right]) => right.length - left.length),
    ),
  },
  test: {
    ...inherited.test,
    setupFiles: [...(inherited.test?.setupFiles ?? []), 'test/setup-app-surface.ts'],
    include: ['test/**/*.test.{ts,tsx}'],
    exclude: ['test/**/*.browser.test.ts'],
    // 本包会真实暂存并摘要完整插件依赖闭包；四路并发会让多个 beforeAll 争抢磁盘，
    // 直至同时撞上 60 秒上限。两路仍保留并行度，也不靠放宽超时掩盖慢初始化。
    hookTimeout: 60_000,
    minWorkers: 1,
    maxWorkers: 2,
    coverage: { enabled: false },
  },
});

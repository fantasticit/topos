import path from 'node:path';
import { defineWorkspace } from 'vitest/config';
import plugin from './vitest.config.js';
import app from '../topos-app/vitest.config.js';
import host from '../topos-host/vitest.config.js';
import cli from '../topos-cli/vitest.config.js';
/** 合并真实消费者的集成覆盖率，插件代码仍按原门槛计量。 */
export default defineWorkspace([
  {
    ...plugin,
    root: path.resolve(__dirname, '.'),
    test: { ...plugin.test, name: 'automation-plugin', include: ['test/**/*.test.{ts,tsx}'] },
  },
  {
    ...app,
    root: path.resolve(__dirname, '../topos-app'),
    test: {
      ...app.test,
      name: 'automation-app',
      include: [
        'test/integration/automation*.test.{ts,tsx}',
        'test/integration/diagnostics-export.test.tsx',
      ],
    },
  },
  {
    ...host,
    root: path.resolve(__dirname, '../topos-host'),
    test: {
      ...host.test,
      name: 'automation-host',
      include: [
        'test/automation/**/*.test.ts',
        'test/connectors/automation.test.ts',
        'test/diagnostics/**/*.test.ts',
      ],
    },
  },
  {
    ...cli,
    root: path.resolve(__dirname, '../topos-cli'),
    test: { ...cli.test, name: 'automation-cli', include: ['test/commands/automation*.test.ts'] },
  },
]);

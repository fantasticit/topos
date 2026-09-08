import path from 'node:path';
import { defineWorkspace } from 'vitest/config';
import plugin from './vitest.config.js';
import app from '../topos-app/vitest.config.js';
import host from '../topos-host/vitest.config.js';
/** 合并真实消费者的集成覆盖率，插件代码仍按原门槛计量。 */
export default defineWorkspace([
  {
    ...plugin,
    root: path.resolve(__dirname, '.'),
    test: { ...plugin.test, name: 'wiki-plugin', include: ['test/**/*.test.{ts,tsx}'] },
  },
  {
    ...app,
    root: path.resolve(__dirname, '../topos-app'),
    test: { ...app.test, name: 'wiki-app', include: ['test/integration/plugin-surfaces.test.ts'] },
  },
  {
    ...host,
    root: path.resolve(__dirname, '../topos-host'),
    test: { ...host.test, name: 'wiki-host', include: ['test/wiki*.test.ts'] },
  },
]);

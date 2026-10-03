import path from 'node:path';
import { defineWorkspace } from 'vitest/config';
import plugin from './vitest.config.js';
/** 插件的实现与行为测试同包归属；覆盖率不再依赖宿主里已经迁走的测试。 */
export default defineWorkspace([
  {
    ...plugin,
    root: path.resolve(__dirname, '.'),
    test: { ...plugin.test, name: 'automation-plugin', include: ['test/**/*.test.{ts,tsx}'] },
  },
]);

import { fileURLToPath } from 'node:url';
import { configDefaults, mergeConfig } from 'vitest/config';
import base from './vitest.config.js';

export default mergeConfig(base, {
  resolve: {
    alias: [
      {
        // 通过真实的依赖铺设算法验证临时目录，无需先生成插件运行时的 dist。
        find: '../../topos-plugin-runtime/dist/runtime-dependencies.js',
        replacement: fileURLToPath(
          new URL('../topos-plugin-runtime/src/runtime-dependencies.ts', import.meta.url),
        ),
      },
    ],
  },
  test: {
    exclude: [
      ...configDefaults.exclude,
      'test/sidecar-bundle.test.ts',
      'test/window-rescue.test.ts',
    ],
  },
});

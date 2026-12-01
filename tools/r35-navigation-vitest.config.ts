import path from 'node:path';
import config from './r35-vitest.config.js';
const root = process.cwd();
export default {
  ...config,
  resolve: {
    ...config.resolve,
    alias: {
      ...Object.fromEntries(Object.entries(config.resolve!.alias!).filter(([key]) => key !== '@')),
      '@testing-library/react': path.resolve(root, 'node_modules/@testing-library/react'),
      '@xterm/xterm': path.resolve(root, '../topos-plugin-terminal/node_modules/@xterm/xterm'),
      '@xterm/addon-fit': path.resolve(
        root,
        '../topos-plugin-terminal/node_modules/@xterm/addon-fit',
      ),
      '@/control.js': path.resolve(root, '../topos-plugin-terminal/src/control.ts'),
      '@': path.resolve(root, 'src'),
    },
  },
  test: {
    ...config.test,
    setupFiles: [path.resolve(root, 'test/setup.ts')],
    include: ['../../tools/r35-navigation.test.tsx'],
  },
};

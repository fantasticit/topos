import base from '../../../../../packages/topos-app/vitest.config';
import path from 'node:path';

export default {
  ...base,
  resolve: {
    ...base.resolve,
    alias: {
      ...base.resolve?.alias,
      '@testing-library/react': path.resolve(
        __dirname,
        '../../../../../packages/topos-app/node_modules/@testing-library/react',
      ),
      '@testing-library/user-event': path.resolve(
        __dirname,
        '../../../../../packages/topos-app/node_modules/@testing-library/user-event',
      ),
      antd: path.resolve(__dirname, '../../../../../packages/topos-app/node_modules/antd'),
    },
  },
  test: {
    ...base.test,
    include: [path.join(__dirname, 'trajectory-entry.test.tsx')],
    setupFiles: [path.resolve(__dirname, '../../../../../packages/topos-app/test/setup.ts')],
  },
};

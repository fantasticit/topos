import { defineConfig } from 'vitest/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  root: here,
  resolve: {
    alias: [
      {
        find: /^@\/(.*)\.js$/,
        replacement: `${path.resolve(here, 'src')}/$1.ts`,
      },
      { find: '@', replacement: path.resolve(here, 'src') },
    ],
  },
  test: { environment: 'node', include: ['test/**/*.test.ts'] },
});

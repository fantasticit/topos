import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { defineConfig } from 'vite';

const packageRoot = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig({
  root: path.join(packageRoot, 'surface'),
  base: './',
  build: {
    emptyOutDir: true,
    outDir: path.join(packageRoot, 'dist/surface-app'),
    rollupOptions: {
      input: {
        index: path.join(packageRoot, 'surface/index.html'),
        'member-cards': path.join(packageRoot, 'surface/member-cards.html'),
        'team-activity': path.join(packageRoot, 'surface/team-activity.html'),
      },
    },
  },
});

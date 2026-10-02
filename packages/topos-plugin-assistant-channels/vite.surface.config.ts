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
        settings: path.join(packageRoot, 'surface/settings.html'),
      },
    },
  },
});

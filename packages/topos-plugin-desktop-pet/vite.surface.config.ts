import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const packageRoot = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig({
  root: path.join(packageRoot, 'surface'),
  base: './',
  resolve: { alias: { '@': path.join(packageRoot, 'src') } },
  build: {
    emptyOutDir: true,
    outDir: path.join(packageRoot, 'dist/surface-app'),
    rollupOptions: {
      input: {
        'settings/index': path.join(packageRoot, 'surface/settings/index.html'),
        'composer/index': path.join(packageRoot, 'surface/composer/index.html'),
      },
    },
  },
});

import { defineConfig } from 'vite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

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
        index: path.join(packageRoot, 'surface/index.html'),
        'setup/index': path.join(packageRoot, 'surface/setup/index.html'),
      },
    },
  },
});

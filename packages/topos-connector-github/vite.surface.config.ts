import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

export default defineConfig({
  root: fileURLToPath(new URL('./surface', import.meta.url)),
  base: './',
  build: {
    outDir: fileURLToPath(new URL('./dist/surface-app', import.meta.url)),
    emptyOutDir: true,
  },
});

import { defineConfig } from 'vite';
import { embeddedSurfaceBuild } from '../../tools/vite-embedded-surface.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const packageRoot = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig(({ mode }) =>
  mode === 'embedded'
    ? {
        ...embeddedSurfaceBuild(packageRoot, 'src/surface/embedded.ts'),
        resolve: { alias: { '@': path.join(packageRoot, 'src') } },
      }
    : {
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
      },
);

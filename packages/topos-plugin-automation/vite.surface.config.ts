import { defineConfig } from 'vite';
import { embeddedSurfaceBuild } from '../../tools/vite-embedded-surface.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const packageRoot = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig(({ mode }) =>
  mode === 'embedded'
    ? embeddedSurfaceBuild(packageRoot, 'src/surface/embedded.ts')
    : {
        root: path.join(packageRoot, 'surface'),
        base: './',
        build: {
          emptyOutDir: true,
          outDir: path.join(packageRoot, 'dist/surface-app'),
          rollupOptions: {
            input: {
              index: path.join(packageRoot, 'surface/index.html'),
              'diagnostics/index': path.join(packageRoot, 'surface/diagnostics/index.html'),
            },
          },
        },
      },
);

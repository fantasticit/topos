import { defineConfig } from 'vite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { embeddedSurfaceBuild } from '../../tools/vite-embedded-surface.mjs';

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
            input: path.join(packageRoot, 'surface/index.html'),
          },
        },
      },
);

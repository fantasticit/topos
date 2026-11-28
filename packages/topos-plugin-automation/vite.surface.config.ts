import { defineConfig } from 'vite';
import { embeddedSurfaceBuild } from '../../tools/vite-embedded-surface.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const packageRoot = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig(({ mode }) => {
  if (mode === 'embedded-settings') {
    return embeddedSurfaceBuild(
      packageRoot,
      'src/surface/settings-embedded.ts',
      'settings-embedded.js',
    );
  }
  if (mode === 'embedded-diagnostics') {
    return embeddedSurfaceBuild(
      packageRoot,
      'src/surface/diagnostics/embedded.ts',
      'diagnostics-embedded.js',
    );
  }
  if (mode === 'embedded') {
    return embeddedSurfaceBuild(packageRoot, 'src/surface/embedded.ts');
  }
  return {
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
  };
});

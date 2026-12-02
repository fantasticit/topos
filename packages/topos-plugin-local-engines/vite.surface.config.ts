import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { defineConfig } from 'vite';
import { embeddedSurfaceBuild } from '../../tools/vite-embedded-surface.mjs';

const packageRoot = fileURLToPath(new URL('.', import.meta.url));
/** 隔离界面每块一张页面（与清单里 `declares.surfaces[].entry` 一一对应；设置页走嵌入式入口）。 */
const ENTRIES = ['details', 'turn', 'grant'];

export default defineConfig(({ mode }) =>
  mode === 'embedded'
    ? embeddedSurfaceBuild(packageRoot, 'src/surface/embedded.tsx')
    : {
        root: path.join(packageRoot, 'surface'),
        base: './',
        build: {
          emptyOutDir: true,
          outDir: path.join(packageRoot, 'dist/surface-app'),
          rollupOptions: {
            input: Object.fromEntries(
              ENTRIES.map((entry) => [entry, path.join(packageRoot, `surface/${entry}.html`)]),
            ),
          },
        },
      },
);

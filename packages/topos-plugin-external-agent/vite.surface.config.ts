import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { defineConfig } from 'vite';

const packageRoot = fileURLToPath(new URL('.', import.meta.url));
/** 每一块界面一张页面（与清单里 `declares.surfaces[].entry` 一一对应）。 */
const ENTRIES = ['center', 'settings', 'runs', 'details', 'turn', 'grant', 'identity', 'directory'];

export default defineConfig({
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
});

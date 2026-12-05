import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import { embeddedSurfaceBuild } from '../../tools/vite-embedded-surface.mjs';

const packageRoot = fileURLToPath(new URL('.', import.meta.url));

/**
 * 两份产物，都落在 `dist/surface-app/`：
 * - 缺省：设置页的内嵌模块 `embedded.js`；
 * - `--mode handoff`：接管卡的独立页面 `handoff/index.html`（输入请求槽只认独立页面）。
 */
export default defineConfig(({ mode }) =>
  mode === 'handoff'
    ? {
        root: path.join(packageRoot, 'src/surface'),
        base: './',
        build: {
          emptyOutDir: false,
          outDir: path.join(packageRoot, 'dist/surface-app'),
          rollupOptions: {
            input: { 'handoff/index': path.join(packageRoot, 'src/surface/handoff/index.html') },
          },
        },
      }
    : embeddedSurfaceBuild(packageRoot, 'src/surface/embedded.tsx'),
);

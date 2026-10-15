import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { defineConfig } from 'vite';

const packageRoot = fileURLToPath(new URL('.', import.meta.url));

/**
 * 本插件几块隔离界面的**本地预览**（只给 UX 对照验收截图用，不进构建）：
 * `pnpm exec vite --config vite.preview.config.ts --port 5393 --strictPort --host 127.0.0.1`，
 * 打开 `/test/surface-preview/?view=runs|center|details|turn|grant|identity|directory|settings`。
 */
export default defineConfig({
  root: packageRoot,
  resolve: { alias: { '@': path.join(packageRoot, 'src') } },
});

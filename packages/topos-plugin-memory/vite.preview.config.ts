import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const packageRoot = fileURLToPath(new URL('.', import.meta.url));

/** 实现验收预览（只用于截图对照，不进构建产物）：根目录是 `test/surface-preview`。 */
export default defineConfig({
  root: path.join(packageRoot, 'test/surface-preview'),
  resolve: { alias: { '@': path.join(packageRoot, 'src') } },
  server: { host: '127.0.0.1', cors: true },
});

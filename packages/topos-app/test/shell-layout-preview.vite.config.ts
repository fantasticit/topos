import react from '@vitejs/plugin-react';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** 只扫描桌面框架夹具，避免开发入口的可选预览 SDK 干扰视觉验收。 */
export default defineConfig({
  root,
  plugins: [react()],
  resolve: { alias: { '@': path.join(root, 'src') } },
  optimizeDeps: { entries: ['test/shell-layout-preview.html'] },
});

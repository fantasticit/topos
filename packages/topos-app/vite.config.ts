import react from '@vitejs/plugin-react';
import path from 'node:path';
import { defineConfig } from 'vite';

import { toposHostPlugin } from './vite-plugin-host.js';
import { iconWeightsPlugin } from './vite-plugin-icon-weights.js';

export default defineConfig({
  plugins: [react(), toposHostPlugin(), iconWeightsPlugin()],
  resolve: {
    alias: {
      '@topos/plugin-trajectory/surface': path.resolve(
        __dirname,
        '../topos-plugin-trajectory/src/surface',
      ),
      '@': path.resolve(__dirname, 'src'),
    },
  },
  server: {
    port: 5173,
    strictPort: true,
    /*
     * **跑覆盖率与打产物时不要把开着的界面刷掉。**
     *
     * `coverage/lcov-report/` 下是几百个 `.html`，每跑一次 `test:coverage` 整批重写；
     * 它们就躺在 Vite 的根目录里，于是每一个都触发一次整页重载。实测一次覆盖率跑完，
     * dev server 日志是连着几百行 `page reload coverage/lcov-report/…`——用户那一刻
     * 正在看的界面被冲掉，而真正的改动淹在里面看不出来。
     *
     * **`dist` 只忽略本包自己那一份，不能写成通配。** 工作区里 `node_modules` 底下
     * 的 `@topos` 各包是指向 `packages` 里对应目录的软链，它们的产物目录同样会被
     * 通配命中——而**桌面端恰恰是从那些产物取代码的**。写成通配的后果实测过：
     * 改完 `@topos/plugin-team` 重建产物，屏幕上一点变化都没有，因为 dev server
     * 被自己告知"别看那里"。这是一次我自己造出来又自己踩中的回归。
     *
     * 覆盖率报告则是全局忽略：它在哪个包下都不是源码。
     */
    watch: { ignored: ['**/coverage/**', path.resolve(__dirname, 'dist/**')] },
  },
});

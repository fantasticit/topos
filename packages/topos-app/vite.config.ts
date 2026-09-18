import react from '@vitejs/plugin-react';
import path from 'node:path';
import { defineConfig } from 'vite';

import { toposHostPlugin } from './vite-plugin-host.js';
import { iconWeightsPlugin } from './vite-plugin-icon-weights.js';

export default defineConfig({
  plugins: [react(), toposHostPlugin(), iconWeightsPlugin()],
  resolve: {
    alias: { '@': path.resolve(__dirname, 'src') },
  },
  server: { port: 5173, strictPort: true },
});

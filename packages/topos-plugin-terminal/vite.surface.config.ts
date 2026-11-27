import { defineConfig } from 'vite';
import { embeddedSurfaceBuild } from '../../tools/vite-embedded-surface.mjs';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('.', import.meta.url));
export default defineConfig(({ mode }) => {
  const entry = mode === 'production' ? 'terminal-workspace' : mode;
  return embeddedSurfaceBuild(root, `src/surface/${entry}.tsx`, `${entry}.js`);
});

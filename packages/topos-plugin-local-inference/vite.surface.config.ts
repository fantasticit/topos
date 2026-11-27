import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';
import { embeddedSurfaceBuild } from '../../tools/vite-embedded-surface.mjs';

export default defineConfig(
  embeddedSurfaceBuild(fileURLToPath(new URL('.', import.meta.url)), 'src/surface/embedded.tsx'),
);

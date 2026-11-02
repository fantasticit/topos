import { fileURLToPath } from 'node:url';
const dependency = (name) =>
  fileURLToPath(
    new URL(`../../../../packages/topos-plugin-calendar/node_modules/${name}`, import.meta.url),
  );
export default {
  resolve: { alias: { 'react-dom': dependency('react-dom'), react: dependency('react') } },
  esbuild: { jsx: 'automatic' },
  optimizeDeps: { entries: ['openspec/changes/topos-calendar-rich-body/assets/preview.html'] },
  server: { host: '127.0.0.1', port: 5198 },
};

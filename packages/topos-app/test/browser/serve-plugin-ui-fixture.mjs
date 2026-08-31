import { readFile, mkdtemp } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import process from 'node:process';
import { build, createServer, preview } from 'vite';

const root = import.meta.dirname;
const app = path.resolve(root, '../..');
const packages = path.resolve(app, '..');
const scratch = await mkdtemp(path.join(tmpdir(), 'topos-browser-ui-'));
const packageRoots = new Map([
  ['@topos/plugin-context', path.join(packages, 'topos-plugin-context')],
  ['@topos/plugin-artifact', path.join(packages, 'topos-plugin-artifact')],
]);

function assets(request, response, next) {
  const url = new URL(request.url ?? '/', 'http://127.0.0.1');
  if (!url.pathname.startsWith('/fixture-assets/')) {
    next();
    return;
  }
  const [owner, asset] = url.pathname
    .slice('/fixture-assets/'.length)
    .split('/')
    .map(decodeURIComponent);
  const pluginRoot = packageRoots.get(owner);
  if (pluginRoot === undefined || !['dist/ui/bundle.js', 'dist/ui/bundle.css'].includes(asset)) {
    response.writeHead(404).end();
    return;
  }
  void readFile(path.join(pluginRoot, asset)).then(
    (bytes) => {
      response.setHeader(
        'Content-Type',
        asset.endsWith('.js') ? 'text/javascript; charset=utf-8' : 'text/css; charset=utf-8',
      );
      response.setHeader('Cache-Control', 'no-store');
      response.end(bytes);
    },
    () => response.writeHead(404).end(),
  );
}

function config() {
  return {
    configFile: false,
    root,
    publicDir: false,
    cacheDir: path.join(scratch, 'vite-cache'),
    resolve: { alias: { '@': path.join(app, 'src') }, dedupe: ['react', 'react-dom', 'antd'] },
    plugins: [
      {
        name: 'plugin-ui-browser-fixture',
        enforce: 'pre',
        resolveId(id) {
          // 只关闭静态发行目录，确保测到实际HTTP动态入口；插件代码完全不替换。
          return id === '@topos/builtin-plugins/ui' ? '\0fixture-empty-catalog' : undefined;
        },
        load(id) {
          return id === '\0fixture-empty-catalog'
            ? 'export const BUILTIN_UI_MODULES = [];'
            : undefined;
        },
        configureServer(server) {
          server.middlewares.use(assets);
        },
        configurePreviewServer(server) {
          server.middlewares.use(assets);
        },
      },
    ],
    esbuild: { jsx: 'automatic' },
    build: { outDir: path.join(scratch, 'production'), emptyOutDir: true },
    server: {
      host: '127.0.0.1',
      port: 5187,
      strictPort: true,
      hmr: false,
      fs: { allow: [path.resolve(packages, '..')] },
    },
    preview: { host: '127.0.0.1', port: 5188, strictPort: true },
  };
}

const development = await createServer(config());
await development.listen();
await build(config());
const production = await preview(config());
console.log('插件UI开发验收：http://127.0.0.1:5187');
console.log('插件UI生产验收：http://127.0.0.1:5188');
console.log(`仅测试产物目录：${scratch}`);
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => {
    void development.close();
    production.httpServer.close();
  });
}

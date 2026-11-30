import process from 'node:process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { profilerBabelPlugin } from './profile-plugin.mjs';

const app = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(path.join(app, 'package.json'));
const { createServer, build, preview, loadConfigFromFile } = await import(require.resolve('vite'));
const mode = process.argv[2] ?? 'dev';
if (!['dev', 'prod'].includes(mode)) {
  throw new Error('用法：node serve.mjs dev|prod');
}
process.env.NODE_ENV = mode === 'prod' ? 'production' : 'development';
const profiling = process.env.R27G_PROFILE === '1';
const loaded = await loadConfigFromFile(
  {
    command: mode === 'prod' ? 'build' : 'serve',
    mode: mode === 'prod' ? 'production' : 'development',
  },
  path.join(app, 'test/performance/vite-owned.config.mjs'),
);
const base = loaded.config;
const config = {
  ...base,
  root: app,
  configFile: false,
  mode: mode === 'prod' ? 'production' : 'development',
  cacheDir: '/private/tmp/topos-r27g-vite-cache',
  server: { ...base.server, host: '127.0.0.1', port: 5177, strictPort: true },
};
if (profiling) {
  const { default: react } = await import(require.resolve('@vitejs/plugin-react'));
  config.plugins = [
    ...base.plugins
      .flat(Infinity)
      .filter((p) => !['vite:react-babel', 'vite:react-refresh'].includes(p?.name)),
    react({
      include: /\/packages\/[^/]+\/(src|gallery)\/.*\.[jt]sx$/,
      babel: { plugins: [profilerBabelPlugin] },
    }),
  ];
  // React 常规生产构建关闭 Profiler；单独构建 profiling 变体。
  config.resolve = {
    ...base.resolve,
    alias: { ...base.resolve.alias, 'react-dom/client': require.resolve('react-dom/profiling') },
  };
}
let broker;
let serving;
const hostOwner = config.plugins
  .flat(Infinity)
  .find((plugin) => plugin?.name === 'r27g-host-owner')?.api;
try {
  broker = await createServer({
    ...config,
    server: { ...config.server, port: mode === 'prod' ? 5178 : 5177 },
  });
  await broker.listen();
  serving = broker;
  if (mode === 'prod') {
    await build({
      ...config,
      build: {
        outDir: `/private/tmp/topos-r27g-build-${profiling ? 'profile' : 'baseline'}`,
        emptyOutDir: true,
        manifest: true,
        sourcemap: true,
      },
    });
    serving = await preview({
      ...config,
      build: { outDir: `/private/tmp/topos-r27g-build-${profiling ? 'profile' : 'baseline'}` },
      preview: {
        host: '127.0.0.1',
        port: 5177,
        strictPort: true,
        proxy: Object.fromEntries(
          ['/__topos-host', '/__topos-ticket'].map((route) => [route, 'http://127.0.0.1:5178']),
        ),
      },
    });
  }
  console.log(
    `R27g ${mode} profiling=${profiling} http://127.0.0.1:5177/ （Ctrl+C 清理测试自有宿主；复用宿主保留）`,
  );
  await new Promise((resolve) => {
    process.once('SIGINT', resolve);
    process.once('SIGTERM', resolve);
  });
} finally {
  try {
    if (serving && serving !== broker) {
      serving.httpServer.closeAllConnections?.();
      await new Promise((resolve) => serving.httpServer.close(resolve));
    }
    await broker?.close();
  } finally {
    await hostOwner?.close();
  }
}

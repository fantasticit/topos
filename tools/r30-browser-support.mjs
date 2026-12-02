import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const app = path.join(root, 'packages/topos-app');
const require = createRequire(path.join(app, 'package.json'));

export async function r30ViteConfig(cacheDir = '/private/tmp/topos-r30-vite-cache') {
  const { default: react } = await import(
    pathToFileURL(require.resolve('@vitejs/plugin-react')).href
  );
  const alias = {
    '@topos/ui': path.join(root, 'packages/topos-ui/src'),
    '@topos/core/protocol': path.join(root, 'packages/topos-core/src/protocol/index.ts'),
    '@topos/core/thinking': path.join(root, 'packages/topos-core/src/model/thinking.ts'),
    '@topos/core/plugin-commands': path.join(root, 'packages/topos-core/src/plugin/commands.ts'),
    '@topos/core/observability': path.join(root, 'packages/topos-core/src/observability/index.ts'),
    '@topos/plugin-contract': path.join(root, 'packages/topos-plugin-contract/src/index.ts'),
    '@topos/plugin-ui-api': path.join(root, 'packages/topos-plugin-ui-api/src/index.ts'),
    '@topos/doctor': path.join(root, 'packages/topos-doctor/src/index.ts'),
    '@': path.join(app, 'src'),
  };
  for (const name of ['react', 'react-dom', 'antd', '@phosphor-icons/react']) {
    const dependencyRequire =
      name === '@phosphor-icons/react'
        ? createRequire(path.join(root, 'packages/topos-plugin-assistant-channels/package.json'))
        : require;
    alias[name] = path.dirname(dependencyRequire.resolve(`${name}/package.json`));
  }
  return {
    root,
    configFile: false,
    cacheDir,
    plugins: [react()],
    resolve: { alias, dedupe: ['react', 'react-dom'] },
    optimizeDeps: { entries: ['tools/r30-surface.html'] },
    server: { host: '127.0.0.1', port: 0 },
  };
}

export async function listenR30Server(server) {
  // 当前 Vite 的 listen(0) 会回落默认端口；直接让其 HTTP 服务向内核申请端口。
  const http = server.httpServer;
  await new Promise((resolve, reject) => {
    http.once('error', reject);
    http.listen(0, '127.0.0.1', () => {
      http.off('error', reject);
      resolve();
    });
  });
  const address = http.address();
  assertAddress(address);
  return `http://127.0.0.1:${address.port}/`;
}

export function r30PageOptions(options = {}) {
  return {
    viewport: { width: Number(options.width ?? 1200), height: 1000 },
    reducedMotion: 'reduce',
  };
}

function assertAddress(address) {
  if (!address || typeof address === 'string' || address.port === 0) {
    throw new Error('浏览器测试服务尚未返回有效的监听地址。');
  }
}

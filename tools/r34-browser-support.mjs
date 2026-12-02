import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const app = path.join(root, 'packages/topos-app');
const require = createRequire(path.join(app, 'package.json'));
export async function r34ViteConfig() {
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
  for (const name of ['react', 'react-dom', 'antd']) {
    alias[name] = path.dirname(require.resolve(`${name}/package.json`));
  }
  return {
    root,
    configFile: false,
    cacheDir: '/private/tmp/topos-r34-vite-cache',
    plugins: [
      react(),
      {
        name: 'r34-restore-css',
        enforce: 'pre',
        transform(source, id) {
          if (process.env.R34_MUTATION !== 'css') {
            return;
          }
          if (id.split('?')[0].endsWith('/composer-plus.module.css')) {
            return source.replace(/\/\* R34 开始 \*\/[\s\S]*?\/\* R34 结束 \*\//g, '');
          }
          if (id.split('?')[0].endsWith('/summon.module.css')) {
            return source
              .replace(/\/\* R34 开始 \*\/[\s\S]*?\/\* R34 结束 \*\//g, '')
              .replace(
                /\/\* R34 定位开始 \*\/[\s\S]*?\/\* R34 定位结束 \*\//,
                `.pickerNested { position: absolute; left: calc(100% + 8px); top: auto; bottom: 0; }`,
              );
          }
        },
      },
    ],
    resolve: { alias, dedupe: ['react', 'react-dom'] },
    optimizeDeps: { entries: ['tools/r34-surface.html'] },
    server: { host: '127.0.0.1', port: 0 },
  };
}

export async function listenR34Server(server) {
  const http = server.httpServer;
  await new Promise((resolve, reject) => {
    http.once('error', reject);
    http.listen(0, '127.0.0.1', () => {
      http.off('error', reject);
      resolve();
    });
  });
  const address = http.address();
  if (!address || typeof address === 'string' || address.port === 0) {
    throw new Error('R34 测试服务未返回有效的监听地址');
  }
  return `http://127.0.0.1:${address.port}/`;
}

export function readR34Geometry(panel) {
  const picker = panel.querySelector(':scope > [data-summon-menu]');
  const groups = panel.querySelector(':scope > [data-plus-summon-groups]');
  if (!panel.matches('[data-plus-summon-panel]') || !picker || !groups) {
    throw new Error('R34 测量目标必须是包含分组与选择器的二级面板');
  }
  const search = picker.querySelector('[data-summon-search]').closest('.ant-input-affix-wrapper');
  const rows = [...picker.querySelectorAll('[data-summon-id]')];
  const list = rows[0].parentElement;
  const view = panel.ownerDocument.defaultView;
  const box = (node) => {
    const r = node.getBoundingClientRect();
    return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
  };
  return {
    panel: box(panel),
    picker: box(picker),
    search: box(search),
    rows: rows.map(box),
    list: box(list),
    groups: box(groups),
    scrollHeight: list.scrollHeight,
    clientHeight: list.clientHeight,
    scrollWidth: list.scrollWidth,
    clientWidth: list.clientWidth,
    viewport: { width: view.innerWidth, height: view.innerHeight },
    pickerPosition: view.getComputedStyle(picker).position,
  };
}

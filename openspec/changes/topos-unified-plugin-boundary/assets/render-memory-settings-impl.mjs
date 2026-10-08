/**
 * S-MEMORY-01 记忆设置页的实现截图（与 memory-settings-surface-v1.html 初稿逐帧对照，design §23.11）。
 *
 * 用法（仓库根目录）：
 *   PLAYWRIGHT_MODULE=<playwright 模块目录> node openspec/changes/topos-unified-plugin-boundary/assets/render-memory-settings-impl.mjs
 * 脚本自己起两个预览服务：App 的 `gallery/settings-pane-preview.html`（真实 AppSettings，目录里一格合成的
 * pane 界面）与 `@topos/plugin-memory` 的 `vite.preview.config.ts`（真实 owner 界面，假 surface client）。
 * 后者的地址经查询参数递给前者当 iframe 地址，App 里不写任何插件的字。
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const playwrightModule = process.env.PLAYWRIGHT_MODULE;
if (playwrightModule === undefined) {
  throw new Error('请通过 PLAYWRIGHT_MODULE 指定 Playwright 模块目录。');
}
const { chromium } = require(playwrightModule);
const repo = fileURLToPath(new URL('../../../../', import.meta.url));
const out = (name) => new URL(`ux-memory-settings-v1-impl-${name}.png`, import.meta.url).pathname;

function serve(args, cwd, ready) {
  const child = spawn('pnpm', ['exec', 'vite', ...args], {
    cwd,
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`预览服务未就绪：${cwd}`)), 60000);
    child.stdout.on('data', (chunk) => {
      if (String(chunk).includes(ready)) {
        clearTimeout(timer);
        resolve(child);
      }
    });
    child.on('exit', (code) => reject(new Error(`预览服务退出：${String(code)}`)));
  });
}

const app = await serve(
  ['--port', '5391', '--strictPort', '--host', '127.0.0.1'],
  `${repo}packages/topos-app`,
  '5391',
);
const owner = await serve(
  ['--config', 'vite.preview.config.ts', '--port', '5392', '--strictPort'],
  `${repo}packages/topos-plugin-memory`,
  '5392',
);

const PANE = { paneTitle: '记忆', paneDesc: '长期记忆与工作偏好' };
const shots = [
  ['a-pane-light', 'pane', 'light', 1280, false],
  ['a-pane-dark', 'pane', 'dark', 1280, false],
  ['a-pane-narrow', 'pane', 'light', 390, false],
  ['a-edit-light', 'pane', 'light', 1280, true],
  ['a-edit-dark', 'pane', 'dark', 1280, true],
  ['a-edit-narrow', 'pane', 'light', 390, true],
  ['a-disabled-light', 'disabled', 'light', 1280, false],
  ['a-disabled-dark', 'disabled', 'dark', 1280, false],
  ['a-failed-light', 'failed', 'light', 1280, false],
  ['a-failed-dark', 'failed', 'dark', 1280, false],
];

const browser = await chromium.launch({ headless: true });
try {
  for (const [name, frame, scheme, width, edit] of shots) {
    const narrow = width === 390;
    const page = await browser.newPage({
      viewport: { width, height: narrow ? 844 : 800 },
      deviceScaleFactor: narrow ? 2 : 1,
      colorScheme: scheme,
    });
    const paneSrc = `http://127.0.0.1:5392/index.html?scheme=${scheme}${edit ? '&edit=1' : ''}`;
    const params = new URLSearchParams({ ...PANE, frame, scheme, paneSrc });
    await page.goto(`http://127.0.0.1:5391/gallery/settings-pane-preview.html?${params}`);
    await page.waitForSelector('[data-settings-pane^="plugin:"]', { timeout: 30000 });
    await page.click('[data-settings-pane^="plugin:"]');
    await page.waitForTimeout(frame === 'disabled' ? 2500 : 2000);
    if (
      await page.evaluate(
        () => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth,
      )
    ) {
      throw new Error(`${name}：出现横向溢出`);
    }
    await page.screenshot({ path: out(name) });
    await page.close();
  }
} finally {
  await browser.close();
  // pnpm 会再起一层 vite 进程：按进程组整组结束，否则端口一直占着。
  process.kill(-app.pid);
  process.kill(-owner.pid);
}

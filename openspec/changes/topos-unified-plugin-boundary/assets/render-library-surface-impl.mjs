/**
 * S-APP-25 … 26 实现截图：「我的文件」隔离界面在**真实 CSP**下的样子（硬切 C3c）。
 *
 * 用法：PLAYWRIGHT_MODULE=<playwright 模块目录> node render-library-surface-impl.mjs
 * 先 `pnpm --filter @topos/plugin-artifact build` 产出 `dist/surface-app`。本脚本起一个本机
 * 服务：`/plugin-surface/` 按宿主同一份 CSP（`topos-host/src/plugin-surface.ts`）供出界面产物，
 * `/` 是一页模拟承载方——照 App 的握手协议递端口、按方法名应答示例数据（与整壳预览
 * `gallery/app-preview.tsx` 同一份工作区 / 任务 / 文件）。iframe 摆在 App 路由容器的同一位置与
 * 尺寸（1440×900 下 292,128 起 1092×760），截图与 BASELINE 那几张逐像素对照。
 * 设 OUT_DIR 时输出到那里（对照用），否则写进本目录。
 */
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const playwrightModule = process.env.PLAYWRIGHT_MODULE;
if (playwrightModule === undefined) {
  throw new Error('请通过 PLAYWRIGHT_MODULE 指定 Playwright 模块目录。');
}
const { chromium } = require(playwrightModule);
const here = path.dirname(fileURLToPath(import.meta.url));
const dist = path.resolve(here, '../../../../packages/topos-plugin-artifact/dist/surface-app');
const outDir = process.env.OUT_DIR ?? here;
/*
 * 与宿主同一份 CSP。**`HOST_CSP=1` 时逐字照搬**（style-src 只有 'self'）：antd 的样式注入会被拦下，
 * 整页无样式——这是本切片实测到的平台缺陷，截图默认放开内联样式，模拟修好之后的样子。
 */
const CSP = [
  "default-src 'none'",
  "script-src 'self'",
  process.env.HOST_CSP === '1' ? "style-src 'self'" : "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'none'",
  "frame-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css' };
const WORKSPACE = 'ws-demo';
const at = (day, hour, minute) => Date.UTC(2026, 8, day, hour, minute);
const DATA = {
  workspaces: [
    { id: WORKSPACE, name: 'Topos 研发' },
    { id: 'ws-notes', name: '产品资料' },
  ],
  conversations: [
    ['s1', WORKSPACE, '把卡片过一遍，重点看空态'],
    ['s2', WORKSPACE, '要不要补 replay 接线'],
    ['s3', WORKSPACE, 'Windows 上命令工具起不来'],
    ['s4', WORKSPACE, '内置资产扩一轮'],
    ['s5', 'ws-notes', '整理竞品资料与季度规划'],
  ].map(([sessionId, workspaceId, title]) => ({ sessionId, workspaceId, title })),
  rows: [
    [
      'a1',
      'review-transcript.md',
      'document',
      8421,
      at(7, 9, 10),
      'text/markdown',
      's1',
      WORKSPACE,
    ],
    ['a6', '卡片渲染核对表.md', 'document', 2048, at(7, 9, 8), 'text/markdown', 's1', WORKSPACE],
    ['a2', 'cards-matrix.csv', 'data', 1180, at(7, 9, 12), 'text/csv', 's1', WORKSPACE],
    ['a3', '官网/index.html', 'code', 14302, at(7, 9, 15), 'text/html', 's3', WORKSPACE],
    ['a4', '竞品截图.png', 'image', 284901, at(6, 16, 30), 'image/png', 's5', 'ws-notes'],
    [
      'a5',
      '季度规划.pptx',
      'document',
      63700,
      at(6, 16, 35),
      'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      's5',
      'ws-notes',
    ],
  ].map(([id, name, kind, bytes, createdAt, mediaType, sessionId, workspaceId]) => ({
    id,
    name,
    kind,
    status: 'available',
    bytes,
    createdAt,
    mediaType,
    sessionId,
    workspaceId,
  })),
};

function hostPage(scheme, rect) {
  return `<!doctype html><html data-scheme="${scheme}"><head><meta charset="utf-8"><style>
html,body{margin:0;height:100%;background:var(--bg)}
iframe{position:absolute;left:${rect[0]}px;top:${rect[1]}px;width:${rect[2]}px;height:${rect[3]}px;border:0;background:transparent}
</style></head><body><iframe id="f" sandbox="allow-scripts" src="/plugin-surface/index.html?nonce=n1&generation=1"></iframe>
<script>
const data = ${JSON.stringify(DATA)};
const scheme = ${JSON.stringify(scheme)};
const answer = (capability, input) => {
  if (capability === 'appearance.tokens') return { appearance: { scheme, typeSize: 14, fontSmoothing: true } };
  if (capability === 'workspace.list') return { currentWorkspaceId: '${WORKSPACE}', workspaces: data.workspaces };
  if (capability === 'conversation.list') return { conversations: data.conversations };
  if (capability === 'control.call' && input.method === 'library.search-all')
    return { items: data.rows, total: data.rows.length };
  throw new Error('unsupported ' + capability);
};
addEventListener('message', (event) => {
  if (event.data?.kind !== 'topos.surface.connect') return;
  const channel = new MessageChannel();
  channel.port1.onmessage = (message) => {
    const request = message.data;
    let outcome;
    try { outcome = { ok: true, value: answer(request.capability, request.input) }; }
    catch (error) { outcome = { ok: false, error: { code: 'X', message: String(error) } }; }
    channel.port1.postMessage({ kind: 'topos.surface.response', requestId: request.requestId, outcome });
  };
  document.getElementById('f').contentWindow.postMessage(
    { kind: 'topos.surface.connected', protocol: { major: 1, minor: 0 }, surfaceId: 'library', generation: 1 },
    '*', [channel.port2]);
});
</script></body></html>`;
}

function serve() {
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://localhost');
    if (url.pathname.startsWith('/plugin-surface/')) {
      const file = path.join(dist, url.pathname.slice('/plugin-surface/'.length));
      if (!file.startsWith(dist) || !existsSync(file) || !statSync(file).isFile()) {
        response.writeHead(404).end();
        return;
      }
      response.writeHead(200, {
        'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream',
        'Content-Security-Policy': CSP,
        // 沙箱里的界面是不透明源，模块脚本与样式表按 CORS 取；没有这一格整页加载不出来。
        ...(process.env.NO_CORS === '1' ? {} : { 'Access-Control-Allow-Origin': '*' }),
      });
      createReadStream(file).pipe(response);
      return;
    }
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    const rect = (url.searchParams.get('rect') ?? '292,128,1092,760').split(',').map(Number);
    response.end(hostPage(url.searchParams.get('scheme') === 'dark' ? 'dark' : 'light', rect));
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

const server = await serve();
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ headless: true });
try {
  /*
   * 三档：亮 / 暗宽窗（1440×900，App 路由容器 292,128 起 1092×760）与亮色 390px 窄窗
   * （路由容器 16,128 起 358×704）；底色取同一屏基线截图的空白处。
   */
  const cases = [
    ['light', process.env.BG_LIGHT ?? '#ffffff', [1440, 900], [292, 128, 1092, 760], 'light'],
    ['dark', process.env.BG_DARK ?? '#1a1a1e', [1440, 900], [292, 128, 1092, 760], 'dark'],
    ['light', process.env.BG_LIGHT ?? '#ffffff', [390, 844], [16, 128, 358, 704], 'narrow-light'],
  ];
  for (const [scheme, background, viewport, rect, name] of cases) {
    const page = await browser.newPage({ viewport: { width: viewport[0], height: viewport[1] } });
    const violations = [];
    page.on('console', (message) => {
      if (/Content Security Policy|CORS|Refused/u.test(message.text())) {
        violations.push(message.text());
      }
    });
    await page.goto(`${origin}/?scheme=${scheme}&rect=${rect.join(',')}`);
    await page.evaluate(
      (color) => globalThis.document.documentElement.style.setProperty('--bg', color),
      background,
    );
    const frame = page.frameLocator('#f');
    await frame.locator('[data-library-id="a1"]').waitFor({ timeout: 30000 });
    await page.waitForTimeout(800);
    await page.screenshot({
      path: path.join(outDir, `ux-library-surface-v1-impl-page-${name}.png`),
      clip: { x: rect[0], y: rect[1], width: rect[2], height: rect[3] },
    });
    process.stdout.write(`${name} CSP / CORS 违规 ${String(violations.length)} 条\n`);
    await page.close();
  }
} finally {
  await browser.close();
  server.close();
}

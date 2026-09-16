import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const require = createRequire(new URL('../../../packages/topos-app/package.json', import.meta.url));
const { chromium } = require('playwright');
const browser = await chromium.launch({ channel: 'msedge', headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 900, height: 300 } });
  await page.setContent(`<html lang="zh-CN"><style>
  body{margin:0;padding:24px;background:#f2f2f2;font:14px/1.6 'Segoe UI','Microsoft YaHei',sans-serif;color:#222}
  section{display:flex;gap:24px}article{padding:20px;background:white;border-radius:12px;flex:1}.dark{background:#1c1c1c;color:#f2f2f2}
  p{display:flex;gap:12px;align-items:center;margin:14px 0}svg{width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:1.5;color:#8055b1}small{color:#888}
  </style><h3>UX-H1 · 消息工具行 · v1 初稿</h3><section>${['light', 'dark'].map((theme) => `<article class="${theme}"><small>${theme === 'light' ? '亮色' : '暗色'} · 示例状态</small>${['读取对话', '发布消息', '交接任务'].map((label) => `<p><svg viewBox="0 0 24 24"><path d="M4 4h16v12H9l-5 4Z"/></svg>${label}<small>已完成</small></p>`).join('')}</article>`).join('')}</section></html>`);
  await page.screenshot({ path: fileURLToPath(new URL('tool-label-design.png', import.meta.url)) });
} finally {
  await browser.close();
}

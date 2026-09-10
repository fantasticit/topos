import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
const require = createRequire(
  new URL('../../../../packages/topos-app/package.json', import.meta.url),
);
const { chromium } = require('playwright');
const source = readFileSync(
  new URL(
    '../../../../packages/topos-app/src/features/external-agent/model/provider-icons.ts',
    import.meta.url,
  ),
  'utf8',
);
const icons = [...source.matchAll(/(codex|claude|gemini):\s*'(data:[^']+)'/gu)];
const marks = Object.fromEntries(icons.map((m) => [m[1], m[2]]));
const folder =
  '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M3 7V5a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z"/></svg>';
const html = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>外部 Agent 入口 · UX 初稿 v1</title><style>
*{box-sizing:border-box}body{margin:0;padding:36px;font:14px system-ui;background:#f5f5f4;color:#242424}body.dark{background:#171717;color:#ededed}h1{font-size:22px;margin:0 0 24px}h2{font-size:15px;margin:0 0 16px}.scenes{display:grid;grid-template-columns:1fr 1fr;gap:28px}.scene{min-width:0}.surface{background:#fff;border:1px solid #e2e2e0;border-radius:14px;padding:20px}.dark .surface{background:#202020;border-color:#383838}.menu{width:280px;margin:0 0 12px 12px;padding:8px}.row{display:flex;align-items:center;gap:12px;padding:10px;border-radius:8px}.row img{width:22px;height:22px}.dark .codex{filter:invert(1)}.active{background:#ededeb}.dark .active{background:#343434}.muted{opacity:.62;font-size:12px}.menu header{display:flex;justify-content:space-between;padding:4px 10px 8px}.composer{min-height:130px;border-radius:16px}.actions{display:flex;justify-content:space-between;margin-top:52px}.footer{display:flex;align-items:center;gap:14px;flex-wrap:wrap;padding:12px 2px;font-size:12px}.chip{display:inline-flex;align-items:center;gap:7px}.pill{border-radius:8px;padding:6px 10px;background:#eee7df;display:inline-flex;align-items:center;gap:6px}.dark .pill{background:#40372d}.pill img{width:16px;height:16px}.divider{border-top:1px solid #ddd;margin:12px 0}.dark .divider{border-color:#383838}.buttons{display:flex;justify-content:flex-end;gap:12px;margin-top:18px}.button{border-radius:7px;padding:7px 14px;background:#e8e8e6}.dark .button{background:#343434}.primary{background:#242424;color:white}.dark .primary{background:#efefef;color:#161616}.note{margin-top:24px;line-height:1.7}.error{margin-top:18px;border-radius:8px;padding:12px;background:#f9eee8}.dark .error{background:#352b24}
</style><body><h1>外部 Agent 入口 · UX 初稿 v1</h1><div class="scenes"><section class="scene"><h2>S1 · 输入 @ 选择执行者</h2><div class="surface menu"><header><span class="muted">执行者</span><span>⚙</span></header>${['codex', 'claude', 'gemini'].map((id, i) => `<div class="row ${i === 1 ? 'active' : ''}"><img class="${id}" src="${marks[id]}">${['Codex', 'Claude Code', 'Gemini CLI'][i]}</div>`).join('')}<div class="row">◉ <span>象外</span></div></div><div class="surface composer">@<div class="actions"><span>＋&ensp;⌕</span><span>↑</span></div></div><div class="footer"><span class="chip">${folder} 项目 ▾</span><span class="muted">完全访问 ▾</span></div><h2 style="margin-top:24px">S2 · 选中后，仅保留一行控制</h2><div class="surface composer"><span class="pill"><img src="${marks.claude}">Claude Code</span> 检查这份实现<div class="actions"><span>＋&ensp;⌕</span><span>↑</span></div></div><div class="footer"><span class="chip">${folder} 项目 ▾</span><span class="chip">${folder} 执行目录 ▾</span><span class="muted">本次任务授权 ⓘ</span></div></section><section class="scene"><h2>S3 · 选择目录（网页浏览宿主目录，桌面使用原生选择器）</h2><div class="surface"><h2>选择执行目录</h2><div class="chip">${folder} 工作区 / 项目</div><div class="divider"></div><div class="row">← 上一级</div>${['src', 'docs', 'examples'].map((name) => `<div class="row">${folder}${name}<span style="margin-left:auto">›</span></div>`).join('')}<div class="buttons"><span class="button">取消</span><span class="button primary">选择此目录</span></div></div><div class="note muted">取消不改变目录。选择后显示文件夹名，完整路径通过悬停查看。编辑排队指令时目录锁定。加载失败显示重试；目录为空仍可选择。</div><div class="surface note"><h2>S4 · 新仓库与执行失败</h2><div>无首次提交的 Git 仓库可直接执行，沿用目录串行锁，不创建首次提交或修改 Git 配置。</div><div class="error">执行失败<br><span class="muted">无法访问所选目录，请重新选择目录后重试。</span></div><div class="muted" style="margin-top:12px">权限提示说明：已有提交仓库使用工作树；普通目录和新仓库直接执行。错误不显示“已完成”。</div></div></section></div><script>if(location.search.includes('dark'))document.body.classList.add('dark')</script></body></html>`;
const target = new URL('./ux-entry-v1.html', import.meta.url);
writeFileSync(target, html);
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1100, height: 850 } });
  for (const scheme of ['light', 'dark']) {
    await page.goto(`${pathToFileURL(fileURLToPath(target)).href}?${scheme}`);
    await page.screenshot({
      path: fileURLToPath(new URL(`./entry-${scheme}-v1.png`, import.meta.url)),
      fullPage: true,
    });
  }
} finally {
  await browser.close();
}

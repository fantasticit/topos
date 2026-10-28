import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';
import { expect, it } from 'vitest';

it.each(['light', 'dark'])('独立文件界面在 %s 主题下把预览撑满 iframe', async (scheme) => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
    const standalone = await readFile(path.resolve('src/surface/standalone.css'), 'utf8');
    const html = `<!doctype html><html data-scheme="${scheme}"><head><style>
      * { box-sizing: border-box; } body { margin: 0; }
      ${standalone}
      .page { display: flex; height: 100%; min-height: 100%; flex-direction: column; gap: 16px; }
      .content { display: grid; flex: 1; min-height: 0; overflow: hidden; }
      .previewPane { height: 100%; min-height: 0; overflow: hidden; }
    </style></head><body><div id="root"><section class="page">
      <h1>我的文件</h1><div>筛选</div><div>操作</div>
      <div class="content"><div class="previewPane"><header>文件名</header><main>内容</main></div></div>
    </section></div></body></html>`;
    await page.setContent(
      '<iframe title="文件界面" style="height:700px;width:100%;border:0"></iframe>',
    );
    await page.locator('iframe').evaluate((frame, content) => {
      (frame as HTMLIFrameElement).srcdoc = content;
    }, html);
    const frame = page.frameLocator('iframe');
    await frame.locator('.previewPane').waitFor();
    const sizes = await frame.locator('.previewPane').evaluate((preview) => ({
      root: document.querySelector('#root')?.getBoundingClientRect().height ?? 0,
      page: document.querySelector('.page')?.getBoundingClientRect().height ?? 0,
      content: document.querySelector('.content')?.getBoundingClientRect().height ?? 0,
      preview: preview.getBoundingClientRect().height,
      viewport: window.innerHeight,
    }));
    expect(sizes.root).toBeGreaterThanOrEqual(sizes.viewport - 1);
    expect(sizes.page).toBeGreaterThanOrEqual(sizes.viewport - 1);
    expect(sizes.content).toBeGreaterThan(400);
    expect(sizes.preview).toBeGreaterThan(400);
  } finally {
    await browser.close();
  }
});

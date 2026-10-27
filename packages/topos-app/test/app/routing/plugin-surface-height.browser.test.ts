import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';
import { expect, it } from 'vitest';

const stylePath = path.resolve(process.cwd(), 'src/app/routing/plugin-surface-host.module.css');

it.each(['page', 'workspace'])('插件 %s 路由的 iframe 填满宿主提供的高度', async (layout) => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
    const css = await readFile(stylePath, 'utf8');
    await page.setContent(`
      <style>
        * { box-sizing: border-box; }
        body { margin: 0; }
        ${css}
      </style>
      <main style="height: 700px; padding: 20px">
        <div class="retainedRoute" style="height: 100%">
          <div class="surface" data-surface-layout="${layout}" data-surface-ready="true">
            <iframe class="frame" title="测试界面" srcdoc="<!doctype html><html style='height:100%'><body style='margin:0;height:100%'><div id='reader' style='height:100%'>内容</div></body></html>"></iframe>
          </div>
        </div>
      </main>
    `);
    const host = await page.locator('.retainedRoute').boundingBox();
    const surface = await page.locator('.surface').boundingBox();
    const frame = await page.locator('iframe').boundingBox();
    expect(host).not.toBeNull();
    expect(surface).not.toBeNull();
    expect(frame).not.toBeNull();
    expect(surface!.height).toBeGreaterThanOrEqual(host!.height - 1);
    expect(frame!.height).toBeGreaterThanOrEqual(host!.height - 1);
    const reader = await page.frameLocator('iframe').locator('#reader').boundingBox();
    expect(reader).not.toBeNull();
    expect(reader!.height).toBeGreaterThanOrEqual(host!.height - 1);
  } finally {
    await browser.close();
  }
});

it('嵌入式页面型界面的挂载根也获得完整高度', async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
    const css = await readFile(stylePath, 'utf8');
    await page.setContent(`
      <style>* { box-sizing: border-box; } body { margin: 0; } ${css}</style>
      <main style="height: 700px; padding: 20px">
        <div class="surface" data-surface-layout="page" data-surface-ready="true">
          <div class="embedded"><div data-plugin-surface-root="sample"><section style="height:100%">内容</section></div></div>
        </div>
      </main>
    `);
    const host = await page.locator('main').boundingBox();
    for (const selector of ['.surface', '.embedded', '[data-plugin-surface-root]']) {
      const box = await page.locator(selector).boundingBox();
      expect(box!.height).toBeGreaterThanOrEqual(host!.height - 41);
    }
  } finally {
    await browser.close();
  }
});

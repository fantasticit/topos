import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { chromium, webkit } from 'playwright';
import { it, expect } from 'vitest';

const css = readFileSync(
  path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src/surface/standalone.css'),
  'utf8',
);
const paneCss = readFileSync(
  path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../../src/surface/ui/trajectory-pane.module.css',
  ),
  'utf8',
);
const detailRule = paneCss.match(/\.detail\s*\{[^}]*\}/u)?.[0];
if (detailRule === undefined) {
  throw new Error('轨迹详情内容面样式未找到。');
}

function alpha(value: string): number {
  return value.startsWith('rgba') ? Number(value.match(/[\d.]+/gu)?.[3]) : 1;
}

it.each([
  ['Chromium', chromium],
  ['WebKit', webkit],
] as const)('%s 独立界面图片主题的页面与内容面透出宿主背景', async (_name, engine) => {
  const browser = await engine.launch();
  const page = await browser.newPage();
  try {
    await page.setContent(
      '<html data-scheme="dark" data-bg-image="on"><body><div id="root"><section id="content">内容</section><aside class="detail">详情</aside></div></body></html>',
    );
    await page.addStyleTag({
      content: `${css}\n#content { background: var(--surface-content); }\n${detailRule}`,
    });
    const colors = await page.evaluate(() =>
      ['html', 'body', '#root', '#content', '.detail'].map(
        (selector) => getComputedStyle(document.querySelector(selector)!).backgroundColor,
      ),
    );
    expect(colors.map(alpha)).toEqual([0, 0, 0, 0, 0]);
    await page.locator('html').evaluate((root) => {
      delete (root as HTMLElement).dataset['bgImage'];
    });
    const solid = await page.evaluate(() =>
      ['#content', '.detail'].map(
        (selector) => getComputedStyle(document.querySelector(selector)!).backgroundColor,
      ),
    );
    expect(solid.map(alpha)).toEqual([1, 1]);
  } finally {
    await browser.close();
  }
});

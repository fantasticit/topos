import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { chromium, webkit } from 'playwright';
import { it, expect } from 'vitest';

const css = readFileSync(
  path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src/surface/standalone.css'),
  'utf8',
);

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
      '<html data-scheme="dark" data-bg-image="on"><body><div id="root"><section id="content">内容</section></div></body></html>',
    );
    await page.addStyleTag({ content: `${css}\n#content { background: var(--surface-content); }` });
    const colors = await page.evaluate(() =>
      ['html', 'body', '#root', '#content'].map(
        (selector) => getComputedStyle(document.querySelector(selector)!).backgroundColor,
      ),
    );
    expect(colors.map(alpha)).toEqual([0, 0, 0, 0]);
    await page.locator('html').evaluate((root) => {
      delete (root as HTMLElement).dataset['bgImage'];
    });
    const solid = await page
      .locator('#content')
      .evaluate((node) => getComputedStyle(node).backgroundColor);
    expect(alpha(solid)).toBe(1);
  } finally {
    await browser.close();
  }
});

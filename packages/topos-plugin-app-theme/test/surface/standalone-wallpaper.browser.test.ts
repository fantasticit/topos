import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { chromium, webkit } from 'playwright';
import { expect, it } from 'vitest';

const css = readFileSync(
  path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src/surface/standalone.css'),
  'utf8',
);

function alpha(value: string): number {
  return value.startsWith('rgba') ? Number(value.match(/[\d.]+/gu)?.[3]) : 1;
}

function brightness(value: string): number {
  return (value.match(/[\d.]+/gu) ?? []).slice(0, 3).reduce((sum, part) => sum + Number(part), 0);
}

it.each([
  ['Chromium', chromium],
  ['WebKit', webkit],
] as const)('%s 外观独立页按宿主明暗绘制，图片主题透出背景', async (_name, engine) => {
  const browser = await engine.launch();
  const page = await browser.newPage({ colorScheme: 'dark' });
  try {
    await page.setContent(
      '<html data-scheme="light"><body><div id="root"><main><div class="theme-card">主题</div><div class="settings-panel">设置</div></main></div></body></html>',
    );
    await page.addStyleTag({ content: css });
    const light = await page.locator('body').evaluate((node) => {
      const style = getComputedStyle(node);
      return [style.backgroundColor, style.color];
    });
    expect(brightness(light[0] ?? '')).toBeGreaterThan(brightness(light[1] ?? ''));
    expect(await page.locator('html').evaluate((node) => getComputedStyle(node).colorScheme)).toBe(
      'light',
    );

    await page.emulateMedia({ colorScheme: 'light' });
    await page.locator('html').evaluate((root) => {
      (root as HTMLElement).dataset['scheme'] = 'dark';
      (root as HTMLElement).dataset['bgImage'] = 'on';
    });
    const dark = await page.locator('body').evaluate((node) => getComputedStyle(node).color);
    expect(brightness(dark)).toBeGreaterThan(brightness(light[1] ?? ''));
    expect(await page.locator('html').evaluate((node) => getComputedStyle(node).colorScheme)).toBe(
      'dark',
    );
    const surfaces = await page.evaluate(() =>
      ['html', 'body', '#root', '.theme-card', '.settings-panel'].map(
        (selector) => getComputedStyle(document.querySelector(selector)!).backgroundColor,
      ),
    );
    expect(surfaces.map(alpha)).toEqual([0, 0, 0, 0, 0]);
  } finally {
    await browser.close();
  }
});

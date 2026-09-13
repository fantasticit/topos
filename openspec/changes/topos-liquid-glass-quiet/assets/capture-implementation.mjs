/* global document, window */
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(
  new URL('../../../../packages/topos-app/package.json', import.meta.url),
);
const { chromium } = require('playwright');
const chrome =
  process.env.CHROME_BIN ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const base = process.env.TOPOS_PREVIEW_URL ?? 'http://127.0.0.1:5198/app.html';
const browser = await chromium.launch({ headless: true, executablePath: chrome });

function transparent(color) {
  return color === 'transparent' || /rgba\([^)]*,\s*0\)/.test(color);
}

for (const scheme of ['light', 'dark']) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto(`${base}?scheme=${scheme}&conversation`);
  await page.getByRole('button', { name: '设置' }).click();
  await page.getByRole('button', { name: '液态玻璃' }).last().click();
  await page.getByRole('button', { name: '关闭设置' }).click();
  await page.locator('[contenteditable="true"]').fill('@');
  await page.locator('[role="listbox"]').waitFor({ state: 'visible' });

  const metrics = await page.evaluate(() => {
    const styleOf = (selector) => {
      const element = document.querySelector(selector);
      if (element === null) {
        throw new Error(`找不到 ${selector}`);
      }
      const style = window.getComputedStyle(element);
      return {
        background: style.backgroundColor,
        border: style.borderColor,
        shadow: style.boxShadow,
      };
    };
    return {
      viewport: document.documentElement.clientWidth,
      scroll: document.documentElement.scrollWidth,
      main: styleOf('main'),
      composer: styleOf('[data-composer="true"]'),
      composerBody: styleOf('[data-glass-layer="content"] > div'),
      picker: styleOf('[role="listbox"]'),
      textButtons: [...document.querySelectorAll('.ant-btn-text')].map((element) => {
        const style = window.getComputedStyle(element);
        return { border: style.borderColor, shadow: style.boxShadow };
      }),
    };
  });

  if (metrics.scroll > metrics.viewport) {
    throw new Error(`${scheme} 实现出现横向溢出`);
  }
  for (const [name, surface] of [
    ['main', metrics.main],
    ['composer', metrics.composer],
    ['composerBody', metrics.composerBody],
    ['picker', metrics.picker],
  ]) {
    if (!transparent(surface.border)) {
      throw new Error(`${scheme} ${name} 仍有整圈边框`);
    }
  }
  if (metrics.composerBody.shadow !== 'none') {
    throw new Error(`${scheme} 输入器正文仍有第二层阴影`);
  }
  if (
    metrics.textButtons.some((button) => !transparent(button.border) || button.shadow !== 'none')
  ) {
    throw new Error(`${scheme} 文本按钮仍有常驻边框或阴影`);
  }

  await page.screenshot({
    path: fileURLToPath(new URL(`implemented-${scheme}.png`, import.meta.url)),
  });
  await page.close();
}

await browser.close();

/**
 * S-APP-25 … S-APP-28「我的文件」迁入 owner surface 与通用文件来源 UX 初稿的确定性渲染。
 *
 * 用法：PLAYWRIGHT_MODULE=<playwright 模块目录> node render-library-surface.mjs
 * 设计图：渲染同目录 library-surface-v1.html（引真实 tokens.css）。
 * 现状对照：另需 `pnpm --filter @topos/app exec vite --port 5391 --strictPort` 起整壳预览
 *（gallery/app-preview.tsx，真实 App 组件、不连宿主），设 BASELINE=1 时截取。
 */
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const playwrightModule = process.env.PLAYWRIGHT_MODULE;
if (playwrightModule === undefined) {
  throw new Error('请通过 PLAYWRIGHT_MODULE 指定 Playwright 模块目录。');
}
const { chromium } = require(playwrightModule);
const here = new URL('./', import.meta.url);
const source = new URL('library-surface-v1.html', import.meta.url);
const out = (name) => new URL(name, here).pathname;
const origin = process.env.PREVIEW_ORIGIN ?? 'http://localhost:5391';
const WIDE = { width: 1440, height: 900 };
const NARROW = { width: 390, height: 844 };

async function noOverflow(page, label) {
  const overflow = await page.evaluate(
    () => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth,
  );
  if (overflow) {
    throw new Error(`${label}：出现横向溢出`);
  }
}

async function design(browser) {
  for (const scheme of ['light', 'dark']) {
    const page = await browser.newPage({ viewport: WIDE, deviceScaleFactor: 1 });
    await page.goto(`${source.href}?scheme=${scheme}`);
    await page.evaluate(() => globalThis.document.fonts.ready);
    await noOverflow(page, scheme);
    await page.screenshot({ path: out(`ux-library-surface-v1-${scheme}.png`), fullPage: true });
    for (const state of ['nav-a', 'nav-b', 'loading', 'failed', 'disabled', 'overlay']) {
      await page
        .locator(`[data-capture="${state}"]`)
        .screenshot({ path: out(`ux-library-surface-v1-${state}-${scheme}.png`) });
    }
    await page.close();
  }
  const narrow = await browser.newPage({ viewport: NARROW, deviceScaleFactor: 2 });
  await narrow.goto(`${source.href}?scheme=light&narrow=1`);
  await narrow.evaluate(() => globalThis.document.fonts.ready);
  await noOverflow(narrow, '窄窗口');
  await narrow.screenshot({ path: out('ux-library-surface-v1-narrow.png'), fullPage: true });
  await narrow.close();
}

async function open(browser, query, viewport) {
  const page = await browser.newPage({ viewport, deviceScaleFactor: 1 });
  await page.goto(`${origin}/app.html${query}`, { waitUntil: 'networkidle' });
  await page.waitForSelector('#root *', { state: 'attached', timeout: 30000 });
  await page.waitForTimeout(1500);
  return page;
}

async function baseline(browser) {
  for (const scheme of ['light', 'dark']) {
    const suffix = scheme === 'dark' ? '&scheme=dark' : '';
    const library = await open(browser, `?library=1${suffix}`, WIDE);
    await library.screenshot({ path: out(`ux-library-surface-v1-baseline-page-${scheme}.png`) });
    await library.close();

    const palette = await open(browser, `?x=1${suffix}`, WIDE);
    await palette.keyboard.press('Meta+k');
    await palette.waitForTimeout(600);
    await palette.keyboard.type('md');
    await palette.waitForTimeout(1000);
    await palette.screenshot({ path: out(`ux-library-surface-v1-baseline-palette-${scheme}.png`) });
    await palette.close();

    const mention = await open(browser, `?x=1${suffix}`, WIDE);
    await mention.locator('[data-composer-input="true"]').click();
    await mention.keyboard.type('@');
    await mention.waitForTimeout(1000);
    await mention.screenshot({ path: out(`ux-library-surface-v1-baseline-mention-${scheme}.png`) });
    await mention.close();
  }
  const narrow = await open(browser, '?library=1', NARROW);
  await narrow.screenshot({ path: out('ux-library-surface-v1-baseline-page-narrow-light.png') });
  await narrow.close();
}

/**
 * 实现后的整壳：一级入口仍在原位（S-APP-25a），route 槽三态（S-APP-26a–c）。整壳预览没有宿主
 * 替插件开界面会话，`?surface=pending` 演载入中、缺省演打开失败、`?filesPlugin=disabled` 演停用。
 */
async function implementation(browser) {
  const states = [
    ['loading', '&surface=pending'],
    ['failed', ''],
    ['disabled', '&filesPlugin=disabled'],
  ];
  for (const scheme of ['light', 'dark']) {
    const suffix = scheme === 'dark' ? '&scheme=dark' : '';
    for (const [name, query] of states) {
      const page = await open(browser, `?route=files-page${query}${suffix}`, WIDE);
      await page.waitForSelector('[data-surface-state]', { timeout: 15000 });
      await page.screenshot({ path: out(`ux-library-surface-v1-impl-${name}-${scheme}.png`) });
      await page.close();
    }
  }
  const narrow = await open(browser, '?route=files-page&filesPlugin=disabled', NARROW);
  await narrow.screenshot({ path: out('ux-library-surface-v1-impl-disabled-narrow-light.png') });
  await narrow.close();
}

const browser = await chromium.launch({ headless: true });
try {
  if (process.env.BASELINE === '1') {
    await baseline(browser);
  } else if (process.env.IMPL === '1') {
    await implementation(browser);
  } else {
    await design(browser);
  }
} finally {
  await browser.close();
}

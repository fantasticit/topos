/**
 * S-APP-11 … S-APP-17 外部 Agent 界面迁移 UX 初稿的确定性渲染。
 *
 * 用法：PLAYWRIGHT_MODULE=<playwright 模块目录> [VERSION=v2] node render-external-agent-surfaces.mjs
 * 设计图：渲染同目录 external-agent-surfaces-<VERSION>.html（引真实 tokens.css；缺省 v2，v1 为被替代的初稿）。
 * 现状基线另见 render-external-agent-surfaces-baseline.mjs。
 */
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const playwrightModule = process.env.PLAYWRIGHT_MODULE;
if (playwrightModule === undefined) {
  throw new Error('请通过 PLAYWRIGHT_MODULE 指定 Playwright 模块目录。');
}
const { chromium } = require(playwrightModule);
const version = process.env.VERSION ?? 'v2';
const source = new URL(`external-agent-surfaces-${version}.html`, import.meta.url);
const out = (name) => new URL(name, import.meta.url).pathname;

const V2_ONLY = version === 'v1' ? [] : ['s11b'];
const WIDE = ['s11', ...V2_ONLY, 's12', 's13a', 's13b', 's13c', 's14', 's15', 's16', 's17'];
const NARROW = [
  's11',
  ...V2_ONLY,
  's12',
  's13a',
  's13c',
  's14',
  ...(version === 'v1' ? [] : ['s17']),
];

async function open(browser, frame, scheme, narrow, height) {
  const page = await browser.newPage({
    viewport: { width: narrow ? 390 : 1280, height },
    deviceScaleFactor: narrow ? 2 : 1,
  });
  await page.goto(`${source.href}?frame=${frame}&scheme=${scheme}${narrow ? '&narrow=1' : ''}`);
  await page.evaluate(() => globalThis.document.fonts.ready);
  return page;
}

/*
 * 无头 Chromium 对高于**初始**视口的部分不作画（整页截图与事后改视口都只截到背景），
 * 所以先量文档高度，再按这个高度重开一页截图。
 */
async function shoot(browser, frame, scheme, narrow) {
  const probe = await open(browser, frame, scheme, narrow, narrow ? 844 : 800);
  const overflow = await probe.evaluate(
    () =>
      Math.max(
        globalThis.document.documentElement.scrollWidth,
        globalThis.document.body.scrollWidth,
      ) > globalThis.innerWidth,
  );
  if (overflow) {
    throw new Error(`${frame}/${scheme}${narrow ? '/narrow' : ''}：设计稿出现横向溢出`);
  }
  // tokens.css 把根元素钉在视口高度上，文档真实高度要看 body。
  const height = await probe.evaluate(() =>
    Math.max(
      globalThis.document.documentElement.scrollHeight,
      globalThis.document.body.scrollHeight,
    ),
  );
  await probe.close();
  const page = await open(browser, frame, scheme, narrow, height);
  const suffix = narrow ? 'narrow' : scheme;
  await page.screenshot({
    path: out(`ux-external-agent-surfaces-${version}-${frame}-${suffix}.png`),
  });
  await page.close();
}

const browser = await chromium.launch({ headless: true });
try {
  for (const scheme of ['light', 'dark']) {
    for (const frame of WIDE) {
      await shoot(browser, frame, scheme, false);
    }
  }
  for (const frame of NARROW) {
    await shoot(browser, frame, 'light', true);
  }
} finally {
  await browser.close();
}

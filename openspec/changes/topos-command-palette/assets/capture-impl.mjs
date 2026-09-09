/**
 * **实现验收截图**：把真实的 `App`（`packages/topos-app/app.html` 那份整壳预览）跑起来，
 * 唤起命令面板，逐屏截图。
 *
 * 与 `render-ux.mjs` 的分工：那一份出的是**设计稿**（手写 HTML，实现之前画的），
 * 这一份出的是**实现验收**（真实组件，实现之后截的）。两者不能混为一谈，文件名前缀
 * 也不同（`ux-` / `impl-`）。
 *
 * 用法：先在 `packages/topos-app` 起 `npx vite --port 5199 --strictPort`，再
 *       node capture-impl.mjs
 */
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { launchChrome, openPage } from './cdp.mjs';

const BASE = 'http://localhost:5199/app.html';

/** 面板监听的是 window 上的按键，直接派发即可；`setValue` 要走原生 setter 才驱动得动 React。 */
const HELPERS = `
  window.__palette = {
    key: (init) => window.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, ...init })),
    press: (init) => {
      const field = document.querySelector('[data-palette-input]');
      field.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, ...init }));
    },
    setValue: (value) => {
      const field = document.querySelector('[data-palette-input]');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(field, value);
      field.dispatchEvent(new Event('input', { bubbles: true }));
    },
    click: (selector) => document.querySelector(selector).click(),
  };
  true;
`;

const SHOTS = [
  { name: 'impl-01-default-light', steps: [] },
  { name: 'impl-02-search-light', steps: [{ value: '卡片' }] },
  {
    name: 'impl-03-row-actions-light',
    steps: [{ value: '卡片' }, { press: { key: 'ArrowRight' } }],
  },
  {
    name: 'impl-04-confirm-light',
    steps: [
      { value: '卡片' },
      { press: { key: 'ArrowRight' } },
      { click: '[data-palette-actions] [data-palette-row$="/archive"]' },
    ],
  },
  {
    /* 文件行的动作表：这一轮恢复「打开预览」之后，它是那条承诺的验收证据。 */
    name: 'impl-10-file-actions-light',
    steps: [
      { value: '卡片' },
      { press: { key: 'ArrowDown' } },
      { press: { key: 'ArrowDown' } },
      { press: { key: 'ArrowRight' } },
    ],
  },
  { name: 'impl-05-commands-light', steps: [{ value: '>' }] },
  { name: 'impl-06-empty-light', steps: [{ value: '离职交接清单模板' }] },
];

/*
 * **一个尺寸一个浏览器实例。** 窗口尺寸只有启动参数 `--window-size` 说得算：
 * `Emulation.setDeviceMetricsOverride` 只改 DOM 那一侧的视口，`Browser.setWindowBounds`
 * 在 headless 里不生效，而截图走的是按窗口尺寸出图的合成器。
 */
const wide = await launchChrome(9334, '1440,900');
try {
  for (const shot of SHOTS) {
    await capture(wide, shot.name, `${BASE}?scheme=light`, shot.steps, {
      width: 1440,
      height: 900,
    });
  }
  await capture(wide, 'impl-07-default-dark', `${BASE}?scheme=dark`, [], {
    width: 1440,
    height: 900,
  });
  /*
   * 「对话内搜索」那一层：**它与命令面板必须落在同一处**。两层浮层各摆各的位置，
   * 用户每次都要重新找一遍焦点在哪儿。这张图是用来比对的，所以用 ⌘F 开、不开面板。
   */
  await capture(
    wide,
    'impl-09-find-in-conversation.png'.replace('.png', ''),
    `${BASE}?scheme=light`,
    [],
    { width: 1440, height: 900 },
    { opener: `{ code: 'KeyF', key: 'f', ctrlKey: true }`, expect: '[role="dialog"]' },
  );
} finally {
  await wide.close();
}

/*
 * **窄窗口那一档收的是度量，不是截图。**
 *
 * headless 的合成器在这个尺寸上与 DOM 那一侧对不上：`getBoundingClientRect` 说面板
 * 贴边（x=10、宽 410、无横向溢出），截出来的图却是宽屏布局。三种设法都试过——
 * `Emulation.setDeviceMetricsOverride`、`Browser.setWindowBounds`、启动参数
 * `--window-size`——图一张比一张一样。与其存一张会误导评审的图，不如存下这份度量：
 * 它守的正是 UX-07 上那几条（贴边、不缩比例、先砍元信息、横向不溢出）。
 */
const narrow = await launchChrome(9335, '430,860');
try {
  const page = await openPage(narrow.cdp, { width: 430, height: 860, scale: 1 });
  await page.goto(`${BASE}?scheme=light`, 2500);
  await page.evaluate(HELPERS, false);
  await page.evaluate(`window.__palette.key({ code: 'KeyK', key: 'k', ctrlKey: true }); true;`);
  await settle(page);
  await page.evaluate(`window.__palette.setValue('卡片'); true;`);
  await settle(page);
  const metrics = await page.evaluate(`(() => {
    const panel = document.querySelector('[data-palette]');
    const box = panel.getBoundingClientRect();
    const row = document.querySelector('[data-palette-row]');
    const hidden = (selector) => {
      const node = row?.querySelector(selector);
      return node === null || node === undefined || getComputedStyle(node).display === 'none';
    };
    return {
      viewport: innerWidth,
      panel: { x: box.x, width: box.width },
      horizontalOverflow: document.documentElement.scrollWidth > innerWidth,
      // UX-07：次要说明与主动作提示先隐藏，状态徽标留着。
      subtitleHidden: hidden('[class*="sub"]'),
      enterHintHidden: hidden('[class*="enter"]'),
      statePresent: row?.querySelector('[data-phase]') !== null,
      // 页脚在这一档只留前两条加右端那句（窄窗口媒体查询）。
      footerItemsVisible: [
        ...document.querySelectorAll('[data-palette] [class*="footerItem"]'),
      ].filter((node) => getComputedStyle(node).display !== 'none').length,
    };
  })()`);
  writeFileSync(
    fileURLToPath(new URL('impl-08-narrow-metrics.json', import.meta.url)),
    `${JSON.stringify(metrics, null, 2)}\n`,
  );
  process.stdout.write(`impl-08-narrow-metrics: ${JSON.stringify(metrics)}\n`);
  await page.close();
} finally {
  await narrow.close();
}

async function capture(chrome, name, url, steps, viewport, how = {}) {
  /*
   * **1 倍渲染。** 2 倍时 headless 的合成器按 `width × deviceScaleFactor` 去布局，
   * 而 DOM 那一侧仍报 430——于是窄窗口那张截出来的是宽屏布局，DOM 探针却说一切正常
   * （实测踩过一次，图上侧栏没被浮层盖住，`getBoundingClientRect` 却是对的）。
   */
  const page = await openPage(chrome.cdp, { ...viewport, scale: 1 });
  await page.goto(url, 2500);
  await page.evaluate(HELPERS, false);
  const opener = how.opener ?? `{ code: 'KeyK', key: 'k', ctrlKey: true }`;
  await page.evaluate(`window.__palette.key(${opener}); true;`);
  await settle(page);
  for (const step of steps) {
    if (step.value !== undefined) {
      await page.evaluate(`window.__palette.setValue(${JSON.stringify(step.value)}); true;`);
    }
    if (step.press !== undefined) {
      await page.evaluate(`window.__palette.press(${JSON.stringify(step.press)}); true;`);
    }
    if (step.click !== undefined) {
      await page.evaluate(`window.__palette.click(${JSON.stringify(step.click)}); true;`);
    }
    await settle(page);
  }
  const wanted = how.expect ?? '[data-palette]';
  const open = await page.evaluate(`document.querySelector(${JSON.stringify(wanted)}) !== null`);
  if (!open) {
    throw new Error(`${name}: ${wanted} 没有出现，截图无意义。`);
  }
  const out = fileURLToPath(new URL(`${name}.png`, import.meta.url));
  // 截的是视口里那一屏：这几张要看的正是"在这个尺寸下它长什么样"。
  writeFileSync(out, await page.screenshot(undefined, { beyondViewport: false }));
  process.stdout.write(`${name}: ok\n`);
  await page.close();
}

function settle(page) {
  return page.evaluate(
    `new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 120)))`,
  );
}

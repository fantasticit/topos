/**
 * Wire：对话区的几何不随悬停与右侧栏开合跳动（topos-conversation-layout-stability）。
 * 真实的会话视图与输入框，只有后台服务是内存替身。几何只有真浏览器算得出来。
 */
import react from '@vitejs/plugin-react';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, webkit, type Browser, type Page } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { TEST_ALIAS } from '@/../vitest.alias.js';
import { browserTestCacheDir } from '@/../vitest.browser-cache.js';
import { minimumSummonLabelWidth } from '@/features/conversation/ui/composer/composer-toolbar-fit.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
let server: ViteDevServer;
let baseUrl: string;

beforeAll(async () => {
  server = await createServer({
    root,
    configFile: false,
    cacheDir: browserTestCacheDir(import.meta.url),
    plugins: [react()],
    resolve: { alias: { ...TEST_ALIAS } },
    server: { host: '127.0.0.1', port: 0 },
  });
  await server.listen();
  baseUrl = server.resolvedUrls?.local[0] ?? '';
}, 180_000);

afterAll(async () => {
  await server?.close();
});

const composerBody = '[data-composer-body]';

function frameOf(page: Page, selector: string) {
  return page.$eval(selector, (element) => {
    const frame = element.getBoundingClientRect();
    return { left: frame.left, right: frame.right, top: frame.top, bottom: frame.bottom };
  });
}

async function openWorkspace(browser: Browser, width: number, extra = '') {
  const page = await browser.newPage({ viewport: { width, height: 800 } });
  await page.goto(`${baseUrl}test/conversation-layout-stability.html?scheme=dark${extra}`);
  await page
    .locator(extra.includes('pending=initial') ? '[data-toolbar-fit]' : composerBody)
    .waitFor();
  return page;
}

async function toggleInspector(page: Page, open: boolean) {
  await page.locator('[data-inspector-toggle]').click();
  await expect
    .poll(() => page.locator('[data-work-area]').getAttribute('data-inspector-open'))
    .toBe(String(open));
}

/** 这个控件的中心点点得到它自己：几何不重叠，也没有被别的东西盖住。 */
async function clickable(page: Page, selector: string) {
  return page.$eval(selector, (element) => {
    const frame = element.getBoundingClientRect();
    const x = frame.left + frame.width / 2;
    const y = frame.top + frame.height / 2;
    const hit = document.elementFromPoint(x, y);
    return {
      reachable: hit !== null && (element === hit || element.contains(hit)),
      hit: hit?.outerHTML.slice(0, 160) ?? null,
      point: { x, y },
    };
  });
}

async function expectToolbarClear(page: Page) {
  const measured = await page.evaluate(() => {
    const toolbar = document.querySelector<HTMLElement>('[data-toolbar-fit]');
    if (!toolbar) {
      throw new Error('工具栏不存在');
    }
    const boundary = toolbar.getBoundingClientRect();
    const selectors = [
      '[data-plus-toggle]',
      '[data-composer-attach]',
      '[data-workspace-pick]',
      '[data-permission-pick]',
      '[data-summon-chip]',
      '[data-composer-addon]',
      '[data-composer-model]',
      '[data-composer-thinking]',
      '[data-composer-send]',
      '[data-composer-shortcut]',
    ];
    const controls = selectors.flatMap((selector) =>
      [...toolbar.querySelectorAll(selector)].map((element) => ({
        selector,
        rect: element.getBoundingClientRect().toJSON(),
      })),
    );
    return {
      fit: toolbar.dataset.toolbarFit,
      left: boundary.left,
      right: boundary.right,
      controls,
    };
  });
  for (const control of measured.controls) {
    expect(control.rect.left, control.selector).toBeGreaterThanOrEqual(measured.left - 0.5);
    expect(control.rect.right, control.selector).toBeLessThanOrEqual(measured.right + 0.5);
    for (const other of measured.controls.filter((item) => item !== control)) {
      const width =
        Math.min(control.rect.right, other.rect.right) -
        Math.max(control.rect.left, other.rect.left);
      const height =
        Math.min(control.rect.bottom, other.rect.bottom) -
        Math.max(control.rect.top, other.rect.top);
      expect(width <= 0.5 || height <= 0.5, `${control.selector} 与 ${other.selector}`).toBe(true);
    }
  }
  return measured.fit;
}

describe.each([
  ['chromium', chromium],
  ['webkit', webkit],
] as const)('%s', (_name, engine) => {
  let browser: Browser;

  beforeAll(async () => {
    browser = await engine.launch();
  });

  afterAll(async () => {
    await browser?.close();
  });

  it.each([1000, 860])('窗口 %i：开合右侧栏时输入框高度与底边不变', async (width) => {
    const page = await openWorkspace(browser, width);
    try {
      const before = await frameOf(page, composerBody);

      await toggleInspector(page, true);
      const opened = await frameOf(page, composerBody);
      await toggleInspector(page, false);
      const closed = await frameOf(page, composerBody);

      expect(opened.right - opened.left).toBeLessThanOrEqual(480);
      for (const frame of [opened, closed]) {
        expect(
          Math.abs(frame.bottom - frame.top - (before.bottom - before.top)),
        ).toBeLessThanOrEqual(0.5);
        expect(Math.abs(frame.bottom - before.bottom)).toBeLessThanOrEqual(0.5);
      }
    } finally {
      await page.close();
    }
  });

  it('收成图标后工具栏一行放得下，读屏名称不变，点开仍是原来的菜单', async () => {
    const page = await openWorkspace(browser, 820);
    try {
      await toggleInspector(page, true);

      const workspace = await frameOf(page, '[data-workspace-pick]');
      const thinking = await frameOf(page, '[data-composer-thinking]');
      const body = await frameOf(page, composerBody);
      expect(thinking.top).toBe(workspace.top);
      expect(thinking.right).toBeLessThan(body.right);
      // 长模型名只能省略，不能压到发送钮底下。
      const model = await frameOf(page, '[data-composer-model]');
      const send = await frameOf(page, '[data-composer-send]');
      expect(model.right).toBeLessThanOrEqual(thinking.left);
      expect(thinking.right).toBeLessThanOrEqual(send.left);
      const shortcut = await frameOf(page, '[data-composer-shortcut]');
      expect(send.right).toBeLessThanOrEqual(shortcut.left);
      // 模型是这一档唯一还显示文字的控件，要露出足够认出它的几个字。
      const modelName = await frameOf(page, '[data-composer-model] > span');
      expect(modelName.right - modelName.left).toBeGreaterThanOrEqual(48);
      // 图标是这一档唯一看得见的东西，不许被挤窄。
      const icon = await frameOf(page, '[data-composer-compact-icon]');
      expect(icon.right - icon.left).toBe(icon.bottom - icon.top);
      expect(icon.right - icon.left).toBeGreaterThan(0);
      await page.getByRole('button', { name: '思考：关闭思考' }).waitFor();
      // 名字来自视觉隐藏的标签：改成 display: none 时读屏听到的会变成 title 那一句。
      await page.getByRole('button', { name: '一个名字很长的工作区', exact: true }).waitFor();
      for (const [control, hint] of [
        ['[data-workspace-pick]', '工作区：一个名字很长的工作区'],
        ['[data-composer-thinking]', '思考：关闭思考'],
      ] as const) {
        expect(await page.locator(control).getAttribute('title')).toBe(hint);
      }
      expect(await page.locator('[data-permission-pick]').getAttribute('title')).toMatch(/^权限：/);
      expect(await page.locator('[data-composer-model]').getAttribute('title')).toBeTruthy();
      await page.locator('[data-permission-pick]').click();
      await page.locator('[data-permission-menu]').waitFor();
    } finally {
      await page.close();
    }
  });

  const everyControl = [
    '[data-workspace-pick]',
    '[data-permission-pick]',
    '[data-composer-model]',
    '[data-composer-thinking]',
    '[data-composer-send]',
    '[data-composer-shortcut]',
  ];

  const toolbarControls = [
    '[data-plus-toggle]',
    '[data-composer-attach]',
    '[data-workspace-pick]',
    '[data-permission-pick]',
    '[data-summon-chip]',
    '[data-composer-addon]',
    '[data-composer-model]',
    '[data-composer-thinking]',
    '[data-composer-send]',
    '[data-composer-shortcut]',
  ];

  it.each(
    [345, 400, 480, 510, 550, 640].flatMap((width) =>
      ['none', 'present', 'double'].flatMap((addons) =>
        ['normal', 'long'].map((summon) => [width, addons, summon] as const),
      ),
    ),
  )(
    '输入框 %i，附加件 %s，名称 %s：控件互不相交且不越界',
    async (width, addons, summon) => {
      const page = await openWorkspace(
        browser,
        1440,
        `&composerWidth=${String(width)}&addons=${addons}&summon=${summon}`,
      );
      try {
        const { body, controls, fit } = await page.evaluate(
          ({ bodySelector, selectors }) => {
            const rectangle = (element: Element) => {
              const frame = element.getBoundingClientRect();
              return { left: frame.left, right: frame.right, top: frame.top, bottom: frame.bottom };
            };
            const bodyElement = document.querySelector(bodySelector);
            if (bodyElement === null) {
              throw new Error('输入框不存在');
            }
            return {
              body: rectangle(bodyElement),
              fit: document.querySelector('[data-toolbar-fit]')?.getAttribute('data-toolbar-fit'),
              controls: selectors.flatMap((selector) =>
                [...document.querySelectorAll(selector)].map((element, index) => ({
                  selector: `${selector}:${String(index)}`,
                  frame: rectangle(element),
                })),
              ),
            };
          },
          { bodySelector: composerBody, selectors: toolbarControls },
        );
        expect(['full', 'icons', 'tight', 'wrapped']).toContain(fit);
        expect(Math.abs(body.right - body.left - width)).toBeLessThanOrEqual(0.5);
        const addonCount = addons === 'double' ? 2 : Number(addons !== 'none');
        expect(controls.length).toBe(8 + addonCount + Number(summon === 'long'));
        for (const { selector, frame } of controls) {
          expect(frame.left, selector).toBeGreaterThanOrEqual(body.left - 0.5);
          expect(frame.right, selector).toBeLessThanOrEqual(body.right + 0.5);
          for (const other of controls.filter((item) => item.selector !== selector)) {
            const overlapWidth =
              Math.min(frame.right, other.frame.right) - Math.max(frame.left, other.frame.left);
            const overlapHeight =
              Math.min(frame.bottom, other.frame.bottom) - Math.max(frame.top, other.frame.top);
            expect(
              overlapWidth <= 0.5 || overlapHeight <= 0.5,
              `${selector} 与 ${other.selector}`,
            ).toBe(true);
          }
        }
      } finally {
        await page.close();
      }
    },
    60_000,
  );

  async function expectAllReachable(page: Page) {
    const body = await frameOf(page, composerBody);
    for (const control of everyControl) {
      const { reachable, hit, point } = await clickable(page, control);
      expect(reachable, `${control} 在 ${JSON.stringify(point)} 命中 ${hit}`).toBe(true);
      expect((await frameOf(page, control)).right).toBeLessThanOrEqual(body.right);
    }
  }

  it.each([
    ['长芯片', 1000, '&summon=long'],
    ['长芯片', 860, '&summon=long'],
    ['长芯片', 820, '&summon=long'],
    ['左导航展开', 1280, '&nav=open'],
    ['左导航展开', 1000, '&nav=open'],
    ['左导航展开且长芯片', 1000, '&nav=open&summon=long'],
    ['左导航展开，折行兜底', 860, '&nav=open'],
    ['思考需要配置', 1000, '&thinking=invalid'],
    ['思考需要配置', 820, '&thinking=invalid'],
  ])(
    '%s，窗口 %i：每个控件都点得到，不伸出输入框',
    { timeout: 60_000 },
    async (_state, width, extra) => {
      const page = await openWorkspace(browser, width, extra);
      try {
        await toggleInspector(page, true);
        await expectAllReachable(page);
        // 这一档只有模型还显示文字：什么状态下都要认得出是哪个模型。
        const name = await frameOf(page, '[data-composer-model] > span');
        expect(name.right - name.left).toBeGreaterThanOrEqual(24);
      } finally {
        await page.close();
      }
    },
  );

  it('工作区按钮打开的是工作区菜单，不是被压住的权限菜单', async () => {
    const page = await openWorkspace(browser, 1000, '&summon=long');
    try {
      await toggleInspector(page, true);
      await page.locator('[data-workspace-pick]').click();
      await page.locator('[data-workspace-menu]').waitFor();
    } finally {
      await page.close();
    }
  });

  it('输入框够宽时标签全部显示', async () => {
    const page = await openWorkspace(browser, 1440);
    try {
      await toggleInspector(page, true);
      const label = await frameOf(page, '[data-workspace-pick] > span');
      expect(label.right - label.left).toBeGreaterThan(1);
      await expect.poll(() => page.locator('[data-composer-compact-icon]').isVisible()).toBe(false);
    } finally {
      await page.close();
    }
  });

  it.each(['gpt-5', 'Claude', ''])('短模型名在宽输入框维持完整档', async (modelName) => {
    const baseline = await openWorkspace(browser, 1440, '&composerWidth=920&modelName=GPT-5.5');
    const page = await openWorkspace(
      browser,
      1440,
      `&composerWidth=920&modelName=${encodeURIComponent(modelName)}`,
    );
    try {
      expect(await page.locator('[data-toolbar-fit]').getAttribute('data-toolbar-fit')).toBe(
        'full',
      );
      const shortBody = await frameOf(page, composerBody);
      const longBody = await frameOf(baseline, composerBody);
      expect(
        Math.abs(shortBody.bottom - shortBody.top - (longBody.bottom - longBody.top)),
      ).toBeLessThanOrEqual(0.5);
    } finally {
      await page.close();
      await baseline.close();
    }
  });

  it('长芯片随输入框变宽不缩窄，完整与图标档不截断标签', async () => {
    const rank = { wrapped: 0, tight: 1, icons: 2, full: 3 } as const;
    let previousRank = -1;
    let previousFit: keyof typeof rank | null = null;
    let previousLabelWidth = 0;
    let sawTight = false;
    let sawWrapped = false;
    for (const width of [345, 400, 480, 510, 550, 640, 660, 720, 920]) {
      const page = await openWorkspace(
        browser,
        1440,
        `&composerWidth=${String(width)}&summon=long&addons=none`,
      );
      try {
        const measured = await page.evaluate(() => {
          const toolbar = document.querySelector<HTMLElement>('[data-toolbar-fit]');
          const chip = document.querySelector<HTMLElement>('[data-summon-chip]');
          const label = document.querySelector<HTMLElement>('[data-summon-label]');
          return {
            fit: toolbar?.dataset.toolbarFit,
            chipWidth: chip?.getBoundingClientRect().width ?? 0,
            labelWidth: label?.getBoundingClientRect().width ?? 0,
            naturalLabelWidth: label?.scrollWidth ?? 0,
          };
        });
        const fit = measured.fit as keyof typeof rank;
        expect(rank[fit]).toBeGreaterThanOrEqual(previousRank);
        if (previousFit !== 'wrapped') {
          expect(measured.labelWidth + 0.5).toBeGreaterThanOrEqual(previousLabelWidth);
        }
        if (fit === 'full' || fit === 'icons') {
          expect(measured.labelWidth + 0.5).toBeGreaterThanOrEqual(measured.naturalLabelWidth);
        }
        if (fit === 'tight') {
          sawTight = true;
          expect(measured.chipWidth).toBeLessThanOrEqual(96);
        }
        if (fit === 'wrapped') {
          sawWrapped = true;
        }
        if (fit === 'tight' || fit === 'wrapped') {
          expect(measured.labelWidth + 0.5).toBeGreaterThanOrEqual(
            Math.min(measured.naturalLabelWidth, minimumSummonLabelWidth),
          );
        }
        previousRank = rank[fit];
        previousFit = fit;
        previousLabelWidth = measured.labelWidth;
      } finally {
        await page.close();
      }
    }
    expect(sawTight).toBe(true);
    expect(sawWrapped).toBe(true);
  });

  it('模型控件消失时清除右组旧下限', async () => {
    const page = await openWorkspace(browser, 1440, '&composerWidth=510&toggleAddress=true');
    try {
      const right = page.locator('[data-composer-tools="right"]');
      await page.evaluate(() => {
        const group = document.querySelector<HTMLElement>('[data-composer-tools="right"]');
        if (group) {
          group.style.minWidth = '999px';
        }
        document.querySelector<HTMLButtonElement>('[data-toggle-address]')?.click();
      });
      await expect.poll(() => page.locator('[data-composer-model]').count()).toBe(0);
      expect(await right.evaluate((element) => (element as HTMLElement).style.minWidth)).toBe('');
    } finally {
      await page.close();
    }
  });

  it('输入文字时不反复写同一工具栏档位', async () => {
    const page = await openWorkspace(browser, 1440, '&composerWidth=920');
    try {
      await page.evaluate(() => {
        const toolbar = document.querySelector('[data-toolbar-fit]');
        if (!toolbar) {
          throw new Error('工具栏不存在');
        }
        (window as Window & { toolbarWrites?: number }).toolbarWrites = 0;
        new MutationObserver((records) => {
          (window as Window & { toolbarWrites?: number }).toolbarWrites! += records.length;
        }).observe(toolbar, { attributes: true, attributeFilter: ['data-toolbar-fit'] });
      });
      await page
        .locator('[data-composer-body] [contenteditable="true"]')
        .pressSequentially('1234567890');
      expect(
        await page.evaluate(() => (window as Window & { toolbarWrites?: number }).toolbarWrites),
      ).toBe(0);
    } finally {
      await page.close();
    }
  });

  it.each(['after', 'initial'])('待答状态 %s：恢复输入后继续随宽度选档', async (state) => {
    const page = await openWorkspace(
      browser,
      1440,
      `&dynamic=true&composerWidth=920&shrinkWidth=300&addons=none&summon=long${state === 'initial' ? '&pending=initial' : ''}`,
    );
    try {
      if (state === 'after') {
        await page.locator('[data-toggle-pending]').click();
      }
      await page.locator('[data-composer-answer]').waitFor();
      await page.locator('[data-toggle-pending]').click();
      await page.locator('[data-shrink-composer]').click();
      await expect
        .poll(() => page.locator('[data-toolbar-fit]').getAttribute('data-toolbar-fit'))
        .toBe('wrapped');
      await expectToolbarClear(page);
    } finally {
      await page.close();
    }
  });

  it('扩展控件独立变宽后重新选档', async () => {
    const page = await openWorkspace(
      browser,
      1440,
      '&dynamic=true&composerWidth=520&addons=expanding&summon=long',
    );
    try {
      const before = await page.locator('[data-toolbar-fit]').getAttribute('data-toolbar-fit');
      expect(['tight', 'icons']).toContain(before);
      await page.locator('[data-expand-addon]').click();
      await expect
        .poll(() => page.locator('[data-toolbar-fit]').getAttribute('data-toolbar-fit'))
        .toBe('wrapped');
      await expectToolbarClear(page);
    } finally {
      await page.close();
    }
  });

  it('无芯片从宽输入框缩到 345px 后降档', async () => {
    const page = await openWorkspace(
      browser,
      1440,
      '&dynamic=true&composerWidth=920&shrinkWidth=345&addons=none',
    );
    try {
      expect(await page.locator('[data-toolbar-fit]').getAttribute('data-toolbar-fit')).toBe(
        'full',
      );
      await page.locator('[data-shrink-composer]').click();
      await expect
        .poll(() => page.locator('[data-toolbar-fit]').getAttribute('data-toolbar-fit'))
        .not.toBe('full');
      await expectToolbarClear(page);
    } finally {
      await page.close();
    }
  });

  it('首次绘制时工具栏已有档位且控件不相交', async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 800 } });
    try {
      await page.addInitScript(() => {
        const capture = () => {
          const toolbar = document.querySelector<HTMLElement>('[data-toolbar-fit]');
          if (toolbar === null) {
            requestAnimationFrame(capture);
            return;
          }
          const chip = toolbar.querySelector('[data-summon-chip]')?.getBoundingClientRect();
          const model = toolbar.querySelector('[data-composer-model]')?.getBoundingClientRect();
          (
            window as Window & {
              firstToolbarFrame?: {
                fit: string | undefined;
                overlapWidth: number;
                overlapHeight: number;
              };
            }
          ).firstToolbarFrame = {
            fit: toolbar.dataset.toolbarFit,
            overlapWidth:
              chip && model
                ? Math.min(chip.right, model.right) - Math.max(chip.left, model.left)
                : 0,
            overlapHeight:
              chip && model
                ? Math.min(chip.bottom, model.bottom) - Math.max(chip.top, model.top)
                : 0,
          };
        };
        requestAnimationFrame(capture);
      });
      await page.goto(
        `${baseUrl}test/conversation-layout-stability.html?scheme=dark&composerWidth=420&summon=long&addons=present`,
      );
      await expect
        .poll(() =>
          page.evaluate(
            () =>
              (window as Window & { firstToolbarFrame?: { fit: string | undefined } })
                .firstToolbarFrame?.fit,
          ),
        )
        .toBeTruthy();
      const frame = await page.evaluate(
        () =>
          (
            window as Window & {
              firstToolbarFrame?: {
                fit: string | undefined;
                overlapWidth: number;
                overlapHeight: number;
              };
            }
          ).firstToolbarFrame,
      );
      expect(['full', 'icons', 'tight', 'wrapped']).toContain(frame?.fit);
      expect((frame?.overlapWidth ?? 0) <= 0.5 || (frame?.overlapHeight ?? 0) <= 0.5).toBe(true);
      await expectToolbarClear(page);
    } finally {
      await page.close();
    }
  });

  it('临界宽度回涨 2–8px 不升档，超过余量后升档', async () => {
    const page = await openWorkspace(browser, 1440, '&composerWidth=920&summon=long&addons=none');
    const setWidth = (width: number) =>
      page.evaluate(async (next) => {
        const dock = document.querySelector<HTMLElement>('[data-composer-dock]');
        if (!dock) {
          throw new Error('输入框容器不存在');
        }
        dock.style.maxWidth = `${String(next)}px`;
        await new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        );
        return document.querySelector<HTMLElement>('[data-toolbar-fit]')?.dataset.toolbarFit;
      }, width);
    try {
      let previous = await page.locator('[data-toolbar-fit]').getAttribute('data-toolbar-fit');
      let boundary = 0;
      for (let width = 916; width >= 300; width -= 4) {
        const fit = await setWidth(width);
        if (fit !== previous) {
          boundary = width;
          break;
        }
        previous = fit ?? null;
      }
      expect(boundary).toBeGreaterThan(0);
      const compact = await page.locator('[data-toolbar-fit]').getAttribute('data-toolbar-fit');
      for (const growth of [2, 8]) {
        expect(await setWidth(boundary + growth)).toBe(compact);
      }
      expect(await setWidth(boundary + 12)).not.toBe(compact);
      await expectToolbarClear(page);
    } finally {
      await page.close();
    }
  });

  it('同页切换模型名并增减扩展控件时重新测量', async () => {
    const page = await openWorkspace(
      browser,
      1440,
      '&dynamic=true&composerWidth=420&modelName=gpt-5&addons=none&summon=long',
    );
    try {
      for (const selector of [
        '[data-toggle-model-name]',
        '[data-toggle-addons]',
        '[data-toggle-model-name]',
        '[data-toggle-addons]',
      ]) {
        await page.locator(selector).click();
        await expectToolbarClear(page);
      }
    } finally {
      await page.close();
    }
  });

  it('图片放不下一行时只有轨道滚动，对话区不横向滚动', async () => {
    const page = await openWorkspace(browser, 1280, '&images=12');
    try {
      const tile = page.locator('[data-image-grid] img').first();
      await tile.waitFor();
      const measured = await page.evaluate(() => {
        const pane = document.querySelector<HTMLElement>('[data-scroll-pane]');
        const rail = document.querySelector<HTMLElement>('[data-image-rail]');
        const grid = document.querySelector<HTMLElement>('[data-image-grid]');
        return {
          paneClient: pane?.clientWidth,
          paneScroll: pane?.scrollWidth,
          railWidth: rail?.getBoundingClientRect().width,
          shelfWidth: rail?.parentElement?.getBoundingClientRect().width,
          gridClient: grid?.clientWidth,
          gridScroll: grid?.scrollWidth,
        };
      });

      expect(measured.paneScroll).toBe(measured.paneClient);
      expect(measured.railWidth).toBe(measured.shelfWidth);
      expect(measured.gridScroll).toBeGreaterThan(measured.gridClient ?? 0);
      const step = page.locator('[data-image-rail-step="end"]');
      await step.click();
      await page.waitForFunction(() => {
        const grid = document.querySelector('[data-image-grid]');
        return (grid?.scrollLeft ?? 0) > 0;
      });
      expect(await page.locator('[role="dialog"]').count()).toBe(0);
    } finally {
      await page.close();
    }
  });

  it('翻页钮的底、描边与投影不随悬停丢失，键盘焦点看得见', async () => {
    const page = await openWorkspace(browser, 1280, '&images=12');
    try {
      await page.locator('[data-image-grid] img').first().waitFor();
      const step = page.locator('[data-image-rail-step="end"]');
      await step.waitFor();
      const paint = () =>
        step.evaluate((node) => {
          const style = getComputedStyle(node);
          return {
            fill: style.backgroundColor,
            shadow: style.boxShadow,
            edge: style.borderTopColor,
          };
        });
      await page.mouse.move(0, 0);
      const rest = await paint();
      await step.hover();
      await page.waitForFunction(
        (node) => (node?.getAnimations() ?? []).length === 0,
        await step.elementHandle(),
      );
      const hovered = await paint();

      expect(rest.shadow).not.toBe('none');
      expect(hovered).toEqual(rest);

      await page.mouse.move(0, 0);
      await page.keyboard.press('Shift');
      await step.focus();
      const focus = await step.evaluate((node) => ({
        visible: node.matches(':focus-visible'),
        fill: getComputedStyle(node).backgroundColor,
        edge: getComputedStyle(node).borderTopColor,
      }));
      expect(focus.visible).toBe(true);
      expect(focus.fill).toBe(rest.fill);
      expect(focus.edge).not.toBe(rest.edge);
    } finally {
      await page.close();
    }
  });

  it('减少动态效果时翻页一步到位', async () => {
    const page = await browser.newPage({
      viewport: { width: 1280, height: 800 },
      reducedMotion: 'reduce',
    });
    try {
      await page.goto(`${baseUrl}test/conversation-layout-stability.html?scheme=dark&images=12`);
      await page.locator('[data-image-grid] img').first().waitFor();
      const step = page.locator('[data-image-rail-step="end"]');
      await step.click();
      const samples = await page.evaluate(async () => {
        const grid = document.querySelector('[data-image-grid]');
        const frames: number[] = [];
        for (let index = 0; index < 8; index += 1) {
          frames.push(grid?.scrollLeft ?? 0);
          await new Promise(requestAnimationFrame);
        }
        return frames;
      });

      expect(samples[0]).toBeGreaterThan(0);
      expect(new Set(samples).size).toBe(1);
    } finally {
      await page.close();
    }
  });

  it('只有一张图时宽度由图决定，不占满整列', async () => {
    const page = await openWorkspace(browser, 1280, '&images=1');
    try {
      await page.locator('[data-image-grid] img').first().waitFor();
      const rail = await frameOf(page, '[data-image-rail]');
      const shelf = await page.$eval('[data-image-rail]', (node) => {
        return node.parentElement?.getBoundingClientRect().width ?? 0;
      });

      expect(rail.right - rail.left).toBeLessThan(shelf);
    } finally {
      await page.close();
    }
  });

  it('悬停图片卡片时几何不变，描边确实变了', async () => {
    const page = await browser.newPage({ viewport: { width: 900, height: 600 } });
    try {
      await page.goto(`${baseUrl}test/conversation-layout-stability.html?scheme=dark&part=image`);
      const tile = page.locator('[data-image-grid] button').first();
      await tile.waitFor();
      await page.locator('[data-image-grid] img').first().waitFor();
      const settled = async () => {
        await page.waitForFunction(
          (node) => (node?.getAnimations() ?? []).length === 0,
          await tile.elementHandle(),
        );
        return tile.evaluate((node) => ({
          box: node.getBoundingClientRect().toJSON() as unknown,
          border: getComputedStyle(node).borderTopColor,
        }));
      };
      const before = await settled();

      await tile.hover();
      const hovered = await settled();

      expect(hovered.box).toEqual(before.box);
      expect(hovered.border).not.toBe(before.border);
    } finally {
      await page.close();
    }
  });
});

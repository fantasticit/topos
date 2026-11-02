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
  await page.locator(composerBody).waitFor();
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
    const hit = document.elementFromPoint(
      frame.left + frame.width / 2,
      frame.top + frame.height / 2,
    );
    return hit !== null && (element === hit || element.contains(hit));
  });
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
        expect(frame.bottom - frame.top).toBe(before.bottom - before.top);
        expect(frame.bottom).toBe(before.bottom);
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

  async function expectAllReachable(page: Page) {
    const body = await frameOf(page, composerBody);
    for (const control of everyControl) {
      expect(await clickable(page, control), control).toBe(true);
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
      expect(await paint()).toMatchObject({ shadow: rest.shadow });

      await page.mouse.click(0, 0);
      await step.click();
      await expect
        .poll(() => step.evaluate((node) => getComputedStyle(node).boxShadow))
        .toBe(rest.shadow);
    } finally {
      await page.close();
    }
  });

  it('减少动态效果下翻到两端，焦点落在已挂载的对侧钮；放大后落在首图', async () => {
    const page = await browser.newPage({
      viewport: { width: 800, height: 800 },
      reducedMotion: 'reduce',
    });
    try {
      await page.goto(`${baseUrl}test/conversation-layout-stability.html?part=focus`);
      await page.locator('[data-image-grid] img').first().waitFor();
      const end = page.locator('[data-image-rail-step="end"]');
      await page.keyboard.press('Shift');
      await end.focus();
      await page.locator('[data-image-grid]').evaluate((node) => {
        node.scrollLeft = node.scrollWidth;
      });
      await expect.poll(() => end.count()).toBe(0);
      const start = page.locator('[data-image-rail-step="start"]');
      await expect.poll(() => start.evaluate((node) => node === document.activeElement)).toBe(true);
      await page.locator('[data-image-grid]').evaluate((node) => {
        node.scrollLeft = 0;
      });
      await expect.poll(() => start.count()).toBe(0);
      await expect.poll(() => end.evaluate((node) => node === document.activeElement)).toBe(true);
      await page.setViewportSize({ width: 1600, height: 800 });
      await expect.poll(() => end.count()).toBe(0);
      await expect
        .poll(() =>
          page
            .locator('[data-image-tile-open]')
            .first()
            .evaluate((node) => node === document.activeElement),
        )
        .toBe(true);
      const first = page.locator('[data-image-tile-open]').first();
      expect(
        await first.evaluate((node) => {
          const sibling =
            node.closest('[data-image-tile]')?.nextElementSibling?.querySelector('button') ?? null;
          return (
            node.matches(':focus-visible') &&
            sibling !== null &&
            getComputedStyle(node).borderTopColor !== getComputedStyle(sibling).borderTopColor
          );
        }),
      ).toBe(true);
    } finally {
      await page.close();
    }
  });

  it('七张异步无缩略图文件行纵向可见且操作无遮挡', async () => {
    const page = await browser.newPage({ viewport: { width: 900, height: 600 } });
    try {
      await page.goto(`${baseUrl}test/conversation-layout-stability.html?part=no-thumbnail`);
      await expect.poll(() => page.locator('[data-image-tile-state="none"]').count()).toBe(7);
      const full = await page.$eval('[data-image-grid]', (node) => {
        const rows = [...node.querySelectorAll('[data-image-tile-state="none"]')];
        const bounds = node.getBoundingClientRect();
        return {
          total: rows.length,
          visible: new Set(
            rows
              .filter((row) => {
                const rect = row.getBoundingClientRect();
                return rect.top >= bounds.top && rect.bottom <= bounds.bottom;
              })
              .map((row) => row.getBoundingClientRect().top),
          ).size,
          scrollWidth: node.scrollWidth,
          clientWidth: node.clientWidth,
        };
      });
      expect(full.visible).toBe(full.total);
      expect(full.total).toBe(7);
      expect(full.scrollWidth).toBe(full.clientWidth);
      for (const step of await page.locator('[data-image-rail-step]').all()) {
        expect(await step.isVisible()).toBe(false);
      }
      for (const button of await page.getByRole('button', { name: '展开文件预览' }).all()) {
        expect(
          await button.evaluate((node) => {
            const rect = node.getBoundingClientRect();
            const hit = document.elementFromPoint(
              rect.left + rect.width / 2,
              rect.top + rect.height / 2,
            );
            return node === hit || node.contains(hit);
          }),
        ).toBe(true);
      }
    } finally {
      await page.close();
    }
  });

  it.each([0, 6])('堆叠文件行第 %i 格展开后正文留在轨内且后续行下移', async (index) => {
    const page = await browser.newPage({ viewport: { width: 900, height: 1000 } });
    try {
      await page.goto(`${baseUrl}test/conversation-layout-stability.html?part=no-thumbnail`);
      await expect.poll(() => page.locator('[data-image-tile-state="none"]').count()).toBe(7);
      const tiles = page.locator('[data-image-tile]');
      const beforeGrid = await frameOf(page, '[data-image-grid]');
      const nextBefore = index === 6 ? null : await tiles.nth(index + 1).boundingBox();
      const card = tiles.nth(index).locator('[data-inline-file]');
      const beforeHeight = (await card.boundingBox())!.height;
      await tiles.nth(index).getByRole('button', { name: '展开文件预览' }).click();
      await expect
        .poll(async () => (await card.boundingBox())?.height ?? 0)
        .toBeGreaterThan(beforeHeight);
      await card.scrollIntoViewIfNeeded();
      const geometry = await page.$eval(
        '[data-image-grid]',
        (grid, selected) => {
          const tile = grid.querySelectorAll<HTMLElement>('[data-image-tile]')[selected]!;
          const card = tile.querySelector<HTMLElement>('[data-inline-file]')!;
          const cardRect = card.getBoundingClientRect();
          const gridRect = grid.getBoundingClientRect();
          const hit = document.elementFromPoint(
            cardRect.left + cardRect.width / 2,
            cardRect.top + cardRect.height / 2,
          );
          return {
            gridHeight: gridRect.height,
            cardBottom: cardRect.bottom,
            gridBottom: gridRect.bottom,
            hit: hit !== null && card.contains(hit),
          };
        },
        index,
      );
      expect(geometry.gridHeight).toBeGreaterThan(beforeGrid.bottom - beforeGrid.top);
      expect(geometry.cardBottom).toBeLessThanOrEqual(geometry.gridBottom);
      expect(geometry.hit).toBe(true);
      if (nextBefore !== null) {
        expect((await tiles.nth(index + 1).boundingBox())!.y).toBeGreaterThan(nextBefore.y);
      }
    } finally {
      await page.close();
    }
  });

  it('堆叠文件行取内容失败后错误提示完整留在轨内', async () => {
    const page = await browser.newPage({ viewport: { width: 900, height: 600 } });
    try {
      await page.goto(
        `${baseUrl}test/conversation-layout-stability.html?part=no-thumbnail-retrieve-failed`,
      );
      await page.locator('[data-image-tile-state="none"]').waitFor();
      await page.getByRole('button', { name: '展开文件预览' }).click();
      await page.locator('[data-inline-file-state="failed"]').waitFor();
      const geometry = await page.$eval('[data-image-grid]', (grid) => {
        const failure = grid.querySelector<HTMLElement>('[data-inline-file-failure]')!;
        const bounds = failure.getBoundingClientRect();
        const gridBounds = grid.getBoundingClientRect();
        const hit = document.elementFromPoint(
          bounds.left + bounds.width / 2,
          bounds.top + bounds.height / 2,
        );
        return {
          height: bounds.height,
          inside: bounds.bottom <= gridBounds.bottom,
          hit: hit !== null && failure.contains(hit),
        };
      });
      expect(geometry.height).toBeGreaterThan(1);
      expect(geometry.inside).toBe(true);
      expect(geometry.hit).toBe(true);
    } finally {
      await page.close();
    }
  });

  it('文件行与失败和不可用格共存时等高且说明留在同一文字列', async () => {
    const page = await browser.newPage({ viewport: { width: 900, height: 1000 } });
    try {
      await page.goto(`${baseUrl}test/conversation-layout-stability.html?part=mixed-failure`);
      await expect.poll(() => page.locator('[data-image-tile-state="failed"]').count()).toBe(1);
      await expect
        .poll(() => page.locator('[data-image-tile-state="unavailable"]').count())
        .toBe(5);
      const geometry = await page.$eval('[data-image-grid]', (grid) => {
        const tiles = [...grid.querySelectorAll<HTMLElement>('[data-image-tile]')];
        const placeholders = [
          ...grid.querySelectorAll<HTMLElement>('[data-image-tile-placeholder]'),
        ];
        return {
          heights: tiles.map((tile) => tile.getBoundingClientRect().height),
          columns: placeholders.flatMap((placeholder) =>
            [...placeholder.querySelectorAll(':scope > span')].map(
              (span) => getComputedStyle(span).gridColumnStart,
            ),
          ),
          titled: placeholders.every((placeholder) =>
            [...placeholder.querySelectorAll(':scope > span')].every(
              (span) => span.getAttribute('title') !== null,
            ),
          ),
        };
      });
      expect(geometry.heights.every((height) => Math.abs(height - geometry.heights[0]!) < 1)).toBe(
        true,
      );
      expect(geometry.columns.every((column) => column === '1')).toBe(true);
      expect(geometry.titled).toBe(true);
    } finally {
      await page.close();
    }
  });

  it('已有文件行而其余缩略图仍待取时纵向堆叠，全部放行后按成功结果切回横轨', async () => {
    const page = await browser.newPage({ viewport: { width: 900, height: 600 } });
    try {
      await page.goto(
        `${baseUrl}test/conversation-layout-stability.html?part=no-thumbnail-pending`,
      );
      await expect.poll(() => page.locator('[data-image-tile-state="none"]').count()).toBe(2);
      expect(await page.locator('[data-image-tile-state="pending"]').count()).toBe(5);

      const stacked = () =>
        page.$eval('[data-image-grid]', (node) => {
          const tiles = [...node.querySelectorAll('[data-image-tile]')];
          const steps = [...node.parentElement!.querySelectorAll('[data-image-rail-step]')];
          return {
            rows: new Set(tiles.map((tile) => tile.getBoundingClientRect().top)).size,
            horizontalOverflow: node.scrollWidth > node.clientWidth,
            visibleSteps: steps.filter((step) => getComputedStyle(step).display !== 'none').length,
          };
        });
      const vertical = { rows: 7, horizontalOverflow: false, visibleSteps: 0 };
      await expect.poll(stacked).toEqual(vertical);

      const geometry = () =>
        page.$eval('[data-image-grid]', (node) => {
          const tiles = [...node.querySelectorAll<HTMLElement>('[data-image-tile]')];
          const fileRow = tiles.find((tile) => tile.dataset['imageTileState'] === 'none');
          const rowHeight = fileRow?.getBoundingClientRect().height ?? 0;
          const heights = tiles.map((tile) => tile.getBoundingClientRect().height);
          const gap = Number.parseFloat(getComputedStyle(node).rowGap);
          return {
            rowHeight,
            heights,
            gridWidth: node.getBoundingClientRect().width,
            gridHeight: node.getBoundingClientRect().height,
            expectedHeight: rowHeight * tiles.length + gap * (tiles.length - 1),
          };
        });
      const initial = await geometry();
      expect(initial.rowHeight).toBeGreaterThan(0);
      expect(initial.heights.every((height) => Math.abs(height - initial.rowHeight) < 1)).toBe(
        true,
      );
      expect(Math.abs(initial.gridHeight - initial.expectedHeight)).toBeLessThan(1);

      await page.evaluate(() => window.dispatchEvent(new Event('release-pending-none')));
      await expect.poll(() => page.locator('[data-image-tile-state="none"]').count()).toBe(6);
      expect(await page.locator('[data-image-tile-state="pending"]').count()).toBe(1);
      await expect.poll(stacked).toEqual(vertical);
      const released = await geometry();
      expect(released.heights.every((height) => Math.abs(height - released.rowHeight) < 1)).toBe(
        true,
      );
      expect(Math.abs(released.gridHeight - initial.gridHeight)).toBeLessThan(1);

      await page.evaluate(() => window.dispatchEvent(new Event('release-pending-ready')));
      await expect.poll(() => page.locator('[data-image-tile-state="ready"]').count()).toBe(1);
      await expect
        .poll(() => page.$eval('[data-image-grid]', (node) => node.scrollWidth > node.clientWidth))
        .toBe(true);
      const horizontal = await page.$eval('[data-image-grid]', (node) => {
        const tile = node.querySelector<HTMLElement>('[data-image-tile-state="ready"]');
        const shot = tile?.querySelector<HTMLElement>('img');
        return {
          direction: getComputedStyle(node).flexDirection,
          tileWidth: tile?.getBoundingClientRect().width ?? 0,
          shotWidth: shot?.getBoundingClientRect().width ?? 0,
          shotHeight: shot?.getBoundingClientRect().height ?? 0,
        };
      });
      expect(horizontal.direction).toBe('row');
      expect(horizontal.tileWidth).toBeLessThan(initial.gridWidth);
      expect(Math.abs(horizontal.shotHeight - (horizontal.shotWidth * 9) / 16)).toBeLessThan(1);
      const reference = await browser.newPage({ viewport: { width: 900, height: 600 } });
      try {
        await reference.goto(`${baseUrl}test/conversation-layout-stability.html?part=focus`);
        await reference.locator('[data-image-tile-state="ready"]').first().waitFor();
        const referenceSize = await reference.$eval('[data-image-tile-state="ready"]', (tile) => ({
          tileWidth: tile.getBoundingClientRect().width,
          shotHeight: tile.querySelector('img')?.getBoundingClientRect().height ?? 0,
        }));
        expect(Math.abs(horizontal.tileWidth - referenceSize.tileWidth)).toBeLessThan(1);
        expect(Math.abs(horizontal.shotHeight - referenceSize.shotHeight)).toBeLessThan(1);
      } finally {
        await reference.close();
      }
    } finally {
      await page.close();
    }
  });

  it('一张异步缩略图成功后从文件行堆叠回到横轨', async () => {
    const page = await browser.newPage({ viewport: { width: 900, height: 600 } });
    try {
      await page.goto(`${baseUrl}test/conversation-layout-stability.html?part=mixed-thumbnail`);
      await expect.poll(() => page.locator('[data-image-tile-state="none"]').count()).toBe(2);
      expect(await page.$eval('[data-image-grid]', (node) => node.scrollWidth)).toBe(
        await page.$eval('[data-image-grid]', (node) => node.clientWidth),
      );
      await page.evaluate(() => window.dispatchEvent(new Event('release-ready-thumbnail')));
      await page.locator('[data-image-tile-state="ready"]').waitFor();
      const widths = await page.$eval('[data-image-grid]', (node) => ({
        scroll: node.scrollWidth,
        client: node.clientWidth,
      }));
      expect(widths.scroll).toBeGreaterThan(widths.client);
      await expect.poll(() => page.locator('[data-image-rail-step="end"]').isVisible()).toBe(true);
      const mixed = page.locator('[data-image-tile-state="none"]').first();
      const mixedWidth = await mixed.evaluate((node) => node.getBoundingClientRect().width);
      expect(mixedWidth).toBeGreaterThan(300);
      expect(mixedWidth).toBeLessThan(500);
      await mixed.getByRole('button', { name: '展开文件预览' }).scrollIntoViewIfNeeded();
      expect(
        await clickable(page, '[data-image-tile-state="none"] [aria-label="展开文件预览"]'),
      ).toBe(true);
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

  it('独张无缩略图仍占满可用列宽', async () => {
    const page = await browser.newPage({ viewport: { width: 900, height: 600 } });
    try {
      await page.goto(`${baseUrl}test/conversation-layout-stability.html?part=single-no-thumbnail`);
      await page.locator('[data-image-tile-state="none"]').waitFor();
      const widths = await page.$eval('[data-image-rail]', (rail) => {
        const parent = rail.parentElement!;
        const parentStyle = getComputedStyle(parent);
        const grid = rail.querySelector<HTMLElement>('[data-image-grid]')!;
        const gridStyle = getComputedStyle(grid);
        const card = rail.querySelector<HTMLElement>('[data-inline-file]')!;
        return {
          column:
            parent.clientWidth -
            parseFloat(parentStyle.paddingLeft) -
            parseFloat(parentStyle.paddingRight),
          rail: rail.getBoundingClientRect().width,
          grid:
            grid.clientWidth -
            parseFloat(gridStyle.paddingLeft) -
            parseFloat(gridStyle.paddingRight),
          card: card.getBoundingClientRect().width,
        };
      });
      expect(widths.rail).toBe(widths.column);
      expect(widths.card).toBe(widths.grid);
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

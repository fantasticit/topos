import react from '@vitejs/plugin-react';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, webkit, type Browser } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { browserTestCacheDir } from '@/../vitest.browser-cache.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
let server: ViteDevServer;
let browser: Browser;
let baseUrl: string;

beforeAll(async () => {
  server = await createServer({
    root,
    configFile: false,
    cacheDir: browserTestCacheDir(import.meta.url),
    plugins: [react()],
    resolve: {
      alias: {
        '@cloud/slide-preview-sdk/style.css': path.join(root, 'test/nslide-sdk-react.stub.css'),
        '@cloud/slide-preview-sdk': path.join(root, 'test/nslide-sdk-react.stub.ts'),
        '@': path.join(root, 'src'),
      },
    },
    server: { host: '127.0.0.1', port: 0 },
  });
  await server.listen();
  baseUrl = server.resolvedUrls?.local[0] ?? '';
  const engine = process.env['TOPOS_BROWSER_ENGINE'] === 'webkit' ? webkit : chromium;
  browser = await engine.launch({
    ...(process.env['TOPOS_BROWSER_CHANNEL'] === undefined
      ? {}
      : { channel: process.env['TOPOS_BROWSER_CHANNEL'] }),
  });
});

afterAll(async () => {
  await browser?.close();
  await server?.close();
});

it('长对话只挂载视口附近轮次，并可跳到未挂载锚点', async () => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 760 } });
  try {
    await page.goto(`${baseUrl}test/transcript-virtualization.html`, { timeout: 15_000 });
    const pane = page.locator('[data-scroll-pane]');
    await pane.waitFor();
    await expect.poll(() => page.locator('article[data-role]').count()).toBeGreaterThan(0);
    expect(await page.locator('[data-outline-anchor]').count()).toBe(240);
    expect(await page.locator('article[data-role]').count()).toBeLessThan(40);
    const [paneBox, outlineBox] = await Promise.all([
      pane.evaluate((node) => node.getBoundingClientRect()),
      page.locator('[data-conversation-outline]').evaluate((node) => node.getBoundingClientRect()),
    ]);
    expect(outlineBox.left).toBeLessThan(paneBox.left + paneBox.width / 2);
    expect(outlineBox.right).toBeLessThan(paneBox.left + 80);
    await page.getByText(/第 120 个回答/).waitFor({ state: 'visible' });
    expect(await pane.evaluate((node) => node.scrollHeight > node.clientHeight * 5)).toBe(true);
    await expect
      .poll(() =>
        pane.evaluate((node) => Math.abs(node.scrollHeight - node.clientHeight - node.scrollTop)),
      )
      .toBeLessThan(3);

    await page.getByRole('button', { name: /用户消息：第 61 个问题/ }).click();
    const target = page.locator('article[data-outline-target="user-60"]');
    await target.waitFor({ state: 'visible' });
    await expect
      .poll(async () => {
        const paneBox = await pane.evaluate((node) => node.getBoundingClientRect());
        const targetBox = await target.evaluate((node) => node.getBoundingClientRect());
        return Math.abs(targetBox.top + targetBox.height / 2 - (paneBox.top + paneBox.height / 2));
      })
      .toBeLessThan(3);
    expect(await page.locator('article[data-role]').count()).toBeLessThan(40);

    await pane.evaluate((node) => {
      node.scrollTop = node.scrollHeight / 2;
      node.dispatchEvent(new Event('scroll'));
    });
    await expect.poll(() => page.locator('article[data-role]').count()).toBeGreaterThan(0);
    expect(await page.locator('article[data-role]').count()).toBeLessThan(40);
    const containingTarget = await page.locator('[data-virtual-index]').evaluateAll((nodes) => {
      const pane = document.querySelector<HTMLElement>('[data-scroll-pane]');
      if (pane === null) {
        return null;
      }
      const box = pane.getBoundingClientRect();
      const readingLine = box.top + box.height / 2;
      const item = nodes.find((node) => {
        const itemBox = node.getBoundingClientRect();
        return itemBox.top <= readingLine && itemBox.bottom > readingLine;
      });
      return item?.querySelector('[data-outline-target]')?.getAttribute('data-outline-target');
    });
    expect(containingTarget).not.toBeNull();
    await expect
      .poll(() =>
        page
          .locator('[data-outline-anchor][aria-current="location"]')
          .getAttribute('data-outline-anchor'),
      )
      .toBe(containingTarget);
  } finally {
    await page.close();
  }
});

it('超过 400 条记录后，最早的消息仍可滚动到达且追加时位置稳定', async () => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 760 } });
  try {
    await page.goto(`${baseUrl}test/transcript-virtualization.html?rounds=260`);
    const pane = page.locator('[data-scroll-pane]');
    const first = page.locator('article[data-outline-target="user-0"]');
    const latest = page.locator('article[data-outline-target="answer-259"]');
    await latest.waitFor();
    const intersectsPane = async (item: typeof latest) => {
      const [message, viewport] = await Promise.all([item.boundingBox(), pane.boundingBox()]);
      return (
        message !== null &&
        viewport !== null &&
        message.y < viewport.y + viewport.height &&
        message.y + message.height > viewport.y
      );
    };
    await expect.poll(() => intersectsPane(latest)).toBe(true);
    expect(await first.count()).toBe(0);
    await pane.evaluate((node) => {
      node.scrollTop = 0;
    });
    await expect.poll(() => intersectsPane(first)).toBe(true);
    expect(await page.locator('[data-outline-anchor]').count()).toBe(520);
    expect(await page.locator('article[data-role]').count()).toBeLessThan(40);

    await page.locator('[data-outline-anchor="user-60"]').evaluate((node) => {
      (node as HTMLElement).click();
    });
    const reading = page.locator('article[data-outline-target="user-60"]');
    const offset = async () => (await reading.boundingBox())!.y - (await pane.boundingBox())!.y;
    await expect.poll(offset).toBeGreaterThan(200);
    await expect.poll(offset).toBeLessThan(500);
    const before = await offset();
    await page.evaluate(() => window.dispatchEvent(new Event('fixture-append-turn')));
    await expect.poll(() => page.locator('[data-outline-anchor]').count()).toBe(522);
    await expect.poll(async () => Math.abs((await offset()) - before)).toBeLessThan(3);
    await pane.evaluate((node) => {
      node.scrollTop = node.scrollHeight;
    });
    await page.locator('article[data-outline-target="answer-260"]').waitFor();
  } finally {
    await page.close();
  }
});

it('从中部跳回首轮时停止在列表上边界，不会反复重渲染成空白', async () => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 760 } });
  try {
    await page.goto(`${baseUrl}test/transcript-virtualization.html`, { timeout: 15_000 });
    const pane = page.locator('[data-scroll-pane]');
    await pane.waitFor();
    await page.locator('[data-outline-anchor="answer-60"]').click();
    await page.locator('article[data-outline-target="answer-60"]').waitFor({ state: 'visible' });

    await page.locator('[data-outline-anchor="user-0"]').evaluate((node) => {
      (node as HTMLElement).click();
    });
    const first = page.locator('article[data-outline-target="user-0"]');
    await first.waitFor({ state: 'visible' });
    expect(await page.locator('article[data-role]').count()).toBeGreaterThan(0);
    const [paneBox, firstBox] = await Promise.all([
      pane.evaluate((node) => node.getBoundingClientRect()),
      first.evaluate((node) => node.getBoundingClientRect()),
    ]);
    expect(firstBox.top).toBeGreaterThanOrEqual(paneBox.top);
    expect(firstBox.bottom).toBeLessThanOrEqual(paneBox.bottom);
    await expect
      .poll(() =>
        page
          .locator('[data-outline-anchor][aria-current="location"]')
          .getAttribute('data-outline-anchor'),
      )
      .toBe('user-0');

    await page.locator('[data-outline-anchor="user-0"]').evaluate((node) => {
      (node as HTMLElement).click();
    });
    await pane.evaluate((node) => {
      node.scrollTop = 400;
      node.dispatchEvent(new Event('scroll'));
    });
    await expect.poll(() => pane.evaluate((node) => node.scrollTop)).toBeGreaterThan(300);

    await pane.evaluate((node) => {
      node.scrollTop = node.scrollHeight;
      node.dispatchEvent(new Event('scroll'));
    });
    await expect
      .poll(() =>
        page
          .locator('[data-outline-anchor][aria-current="location"]')
          .getAttribute('data-outline-anchor'),
      )
      .toBe('answer-119');
  } finally {
    await page.close();
  }
}, 7_000);

it('长目录收为紧凑窗口，悬停项与邻项按距离逐级展开', async () => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 760 } });
  try {
    await page.goto(`${baseUrl}test/transcript-virtualization.html`, { timeout: 15_000 });
    await page.locator('html').evaluate((root) => {
      root.dataset.platform = 'macos';
      root.dataset.titlebar = 'overlay';
      root.style.setProperty('--shell-titlebar-height', '48px');
    });
    const outline = page.locator('[data-conversation-outline]');
    await outline.waitFor();
    const anchors = page.locator('[data-outline-anchor]');
    await expect.poll(() => anchors.count()).toBe(240);

    const [paneBox, outlineBox, trackBackground, visibleCount] = await Promise.all([
      page.locator('[data-scroll-pane]').boundingBox(),
      outline.boundingBox(),
      outline.locator(':scope > div').evaluate((node) => getComputedStyle(node).backgroundColor),
      anchors.evaluateAll((nodes) => {
        const frame = document
          .querySelector<HTMLElement>('[data-conversation-outline]')
          ?.getBoundingClientRect();
        if (frame === undefined) {
          return 0;
        }
        return nodes.filter((node) => {
          const box = node.getBoundingClientRect();
          return box.bottom > frame.top && box.top < frame.bottom;
        }).length;
      }),
    ]);
    expect(outlineBox?.height).toBe(200);
    expect((outlineBox?.x ?? 0) - (paneBox?.x ?? 0)).toBe(8);
    expect((outlineBox?.y ?? 0) + (outlineBox?.height ?? 0) / 2).toBe(
      (paneBox?.y ?? 0) + ((paneBox?.height ?? 0) + 48) / 2,
    );
    expect(trackBackground).toBe('rgba(0, 0, 0, 0)');
    expect(visibleCount).toBeGreaterThanOrEqual(15);
    expect(visibleCount).toBeLessThanOrEqual(17);

    const firstTwo = await Promise.all([0, 1].map((index) => anchors.nth(index).boundingBox()));
    expect((firstTwo[1]?.y ?? 0) - (firstTwo[0]?.y ?? 0)).toBe(12);

    const hovered = anchors.nth(235);
    const hoveredBoxBefore = await hovered.boundingBox();
    await hovered.hover();
    const markGeometry = async () =>
      Promise.all(
        [233, 234, 235, 236, 237].map((index) =>
          anchors
            .nth(index)
            .locator('span')
            .evaluate((node) => ({
              left: node.getBoundingClientRect().left,
              width: node.getBoundingClientRect().width,
            })),
        ),
      );
    await expect
      .poll(async () => (await markGeometry()).map(({ width }) => width))
      .toEqual([12, 18, 28, 18, 12]);
    expect(new Set((await markGeometry()).map(({ left }) => left)).size).toBe(1);
    expect(await hovered.boundingBox()).toEqual(hoveredBoxBefore);

    await page.mouse.move(400, 40);
    await hovered.focus();
    await expect
      .poll(() =>
        Promise.all(
          [233, 234, 235, 236, 237].map((index) =>
            anchors
              .nth(index)
              .locator('span')
              .evaluate((node) => node.getBoundingClientRect().width),
          ),
        ),
      )
      .toEqual([12, 18, 28, 18, 12]);
  } finally {
    await page.close();
  }
});

it('短目录锚点保持固定紧凑节距并在轨道内垂直居中', async () => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 760 } });
  try {
    await page.goto(`${baseUrl}test/transcript-virtualization.html?rounds=2`, { timeout: 15_000 });
    const outline = page.locator('[data-conversation-outline]');
    const anchors = page.locator('[data-outline-anchor]');
    await outline.waitFor();
    await expect.poll(() => anchors.count()).toBe(4);

    const [trackBox, anchorBoxes] = await Promise.all([
      outline.locator(':scope > div').boundingBox(),
      anchors.evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().toJSON())),
    ]);
    const firstBox = anchorBoxes[0];
    const lastBox = anchorBoxes.at(-1);
    const trackCenter = (trackBox?.y ?? 0) + (trackBox?.height ?? 0) / 2;
    const groupCenter = ((firstBox?.y ?? 0) + (lastBox?.y ?? 0) + (lastBox?.height ?? 0)) / 2;
    const centerIntervals = anchorBoxes.slice(1).map((box, index) => {
      const previous = anchorBoxes[index];
      return box.y + box.height / 2 - ((previous?.y ?? 0) + (previous?.height ?? 0) / 2);
    });
    expect(centerIntervals).toEqual([12, 12, 12]);
    expect(Math.abs(groupCenter - trackCenter)).toBeLessThanOrEqual(1);

    const second = anchors.nth(1);
    const secondLabel = await second.getAttribute('aria-label');
    await page.mouse.move(
      (anchorBoxes[1]?.x ?? 0) + (anchorBoxes[1]?.width ?? 0) / 2,
      (anchorBoxes[1]?.y ?? 0) - 1,
    );
    await expect
      .poll(() => page.locator('[data-conversation-outline-tooltip]').textContent())
      .toBe(secondLabel);
    await page.mouse.down();
    await page.mouse.up();
    await expect.poll(() => second.getAttribute('aria-current')).toBe('location');
  } finally {
    await page.close();
  }
});

it('目录提示在相邻锚点之间保持同一个 DOM 节点', async () => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 760 } });
  try {
    await page.goto(`${baseUrl}test/transcript-virtualization.html`, { timeout: 15_000 });
    const anchors = page.locator('[data-outline-anchor]');
    await expect.poll(() => anchors.count()).toBe(240);

    await anchors.nth(235).hover();
    const tooltip = page.locator('[data-conversation-outline-tooltip]');
    await tooltip.waitFor({ state: 'visible' });
    await tooltip.evaluate((node) => {
      node.dataset['retainedProbe'] = 'same-node';
      node.dataset['hiddenHistory'] = '';
      new MutationObserver(() => {
        node.dataset['hiddenHistory'] += `${node.getAttribute('aria-hidden') ?? ''},`;
      }).observe(node, { attributes: true, attributeFilter: ['aria-hidden'] });
    });

    const nextAnchor = anchors.nth(236);
    const nextBox = await nextAnchor.boundingBox();
    const nextLabel = await nextAnchor.getAttribute('aria-label');
    await page.mouse.move(
      (nextBox?.x ?? 0) + (nextBox?.width ?? 0) / 2,
      (nextBox?.y ?? 0) + (nextBox?.height ?? 0) / 2,
      { steps: 16 },
    );
    await expect.poll(() => tooltip.textContent()).toBe(nextLabel);
    expect(await tooltip.getAttribute('data-hidden-history')).not.toContain('true');

    await page.mouse.move(400, 40);
    expect(await tooltip.count()).toBe(1);
    expect(await tooltip.getAttribute('aria-hidden')).toBe('true');

    await nextAnchor.hover();
    await tooltip.waitFor({ state: 'visible' });
    expect(await tooltip.getAttribute('data-retained-probe')).toBe('same-node');
    expect(await tooltip.getAttribute('aria-hidden')).toBe('false');
  } finally {
    await page.close();
  }
});

it('窄窗口仍把目录留在正文左侧并维持唯一滚动激活项', async () => {
  const page = await browser.newPage({ viewport: { width: 700, height: 760 } });
  try {
    await page.goto(`${baseUrl}test/transcript-virtualization.html`, { timeout: 15_000 });
    const pane = page.locator('[data-scroll-pane]');
    await pane.waitFor();
    await pane.evaluate((node) => {
      node.scrollTop = node.scrollHeight / 2;
      node.dispatchEvent(new Event('scroll'));
    });
    await expect
      .poll(() => page.locator('[data-outline-anchor][aria-current="location"]').count())
      .toBe(1);
    const [paneBox, outlineBox, horizontalOverflow] = await Promise.all([
      pane.evaluate((node) => node.getBoundingClientRect()),
      page.locator('[data-conversation-outline]').evaluate((node) => node.getBoundingClientRect()),
      pane.evaluate((node) => node.scrollWidth - node.clientWidth),
    ]);
    expect(outlineBox.right).toBeLessThan(paneBox.left + 80);
    expect(horizontalOverflow).toBeLessThanOrEqual(1);
  } finally {
    await page.close();
  }
});

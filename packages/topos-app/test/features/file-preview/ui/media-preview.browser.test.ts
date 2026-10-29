import path from 'node:path';
import { fileURLToPath } from 'node:url';

import react from '@vitejs/plugin-react';
import { chromium, type Browser } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, expect, it } from 'vitest';

import { TEST_ALIAS } from '@/../vitest.alias.js';
import { browserTestCacheDir } from '@/../vitest.browser-cache.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
let server: ViteDevServer;
let browser: Browser;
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
  browser = await chromium.launch();
}, 180_000);

afterAll(async () => {
  await browser?.close();
  await server?.close();
});

it('真实浏览器可建立音视频播放器并在亮暗、窄窗保留控件', async () => {
  for (const [width, scheme] of [
    [1200, 'light'],
    [1200, 'dark'],
    [700, 'light'],
  ] as const) {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    try {
      page.on('pageerror', (error) => process.stderr.write(`${error.message}\n`));
      page.on('console', (message) => {
        if (message.type() === 'error') {
          process.stderr.write(`${message.text()}\n`);
        }
      });
      await page.goto(`${baseUrl}gallery/media-preview.html?scheme=${scheme}`);
      await page.locator('video').waitFor();
      await page.locator('audio').waitFor({ state: 'attached' });
      expect(
        await page.locator('video').evaluate((media) => (media as HTMLVideoElement).autoplay),
      ).toBe(false);
      expect(
        await page.locator('audio').evaluate((media) => (media as HTMLAudioElement).autoplay),
      ).toBe(false);
      expect(await page.locator('[data-preview-media-state="failed"]').count()).toBe(0);
      expect(await page.getByRole('button', { name: '播放音频' }).isVisible()).toBe(true);
      expect(
        await page.locator('audio').evaluate((media) => (media as HTMLAudioElement).tabIndex),
      ).toBe(-1);
      const overflow = await page
        .locator('[data-preview-media="audio"]')
        .evaluate((element) => element.scrollWidth > element.clientWidth);
      expect(overflow).toBe(false);
      if (width === 1200 && scheme === 'light') {
        await page.locator('[data-preview-media="video"] xg-start').click();
        await page.waitForFunction(() => (document.querySelector('video')?.currentTime ?? 0) > 0);
        await page.getByRole('button', { name: '播放音频' }).click();
        await page.getByRole('button', { name: '暂停音频' }).waitFor();
        await page.waitForFunction(() => (document.querySelector('audio')?.currentTime ?? 0) > 0);
        await page.getByRole('button', { name: '暂停音频' }).click();
        expect(
          await page.locator('audio').evaluate((media) => (media as HTMLAudioElement).paused),
        ).toBe(true);
      }
      if (process.env.CAPTURE_MEDIA === '1') {
        await page.screenshot({
          path: path.resolve(
            root,
            `../../openspec/changes/topos-media-preview-xgplayer/assets/acceptance-${scheme}-${width}.png`,
          ),
        });
      }
    } finally {
      await page.close();
    }
  }
}, 60_000);

it('对话内嵌视频与侧栏一样具有可播放的非零视口', async () => {
  const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
  try {
    await page.goto(`${baseUrl}gallery/media-preview.html?scheme=dark`);
    await page.locator('[data-media-inline-fixture] [data-session-file-card]').click();
    const media = page.locator('[data-media-inline-fixture] video');
    await media.waitFor({ state: 'attached' });
    await page.locator('[data-media-inline-fixture] [data-preview-media-state="ready"]').waitFor();
    const viewport = await media.evaluate((element) => element.getBoundingClientRect());
    expect(viewport.width).toBeGreaterThan(200);
    expect(viewport.height).toBeGreaterThan(100);
    await page.locator('[data-media-inline-fixture] xg-start').click();
    await page.waitForFunction(
      () =>
        ((document.querySelector('[data-media-inline-fixture] video') as HTMLVideoElement | null)
          ?.currentTime ?? 0) > 0,
    );
    await page.locator('[data-media-inline-audio-fixture] [data-session-file-card]').click();
    await page
      .locator('[data-media-inline-audio-fixture] [data-preview-media-state="ready"]')
      .waitFor();
    expect(
      await page
        .locator('[data-media-inline-audio-fixture] [data-preview-media]')
        .evaluate((element) => element.getBoundingClientRect().height),
    ).toBeGreaterThan(100);
    await page.locator('[data-media-inline-audio-fixture] audio').waitFor({ state: 'attached' });
    await page.getByRole('button', { name: '播放音频' }).last().click();
    await page.waitForFunction(
      () =>
        ((
          document.querySelector(
            '[data-media-inline-audio-fixture] audio',
          ) as HTMLAudioElement | null
        )?.currentTime ?? 0) > 0,
    );
    if (process.env.CAPTURE_INLINE_MEDIA === '1') {
      await page.screenshot({
        path: path.resolve(
          root,
          '../../openspec/changes/topos-inline-media-preview/assets/implementation-dark.png',
        ),
        fullPage: true,
      });
    }
    await page.setViewportSize({ width: 700, height: 900 });
    const narrow = await media.evaluate((element) => element.getBoundingClientRect());
    expect(narrow.width).toBeGreaterThan(100);
    expect(narrow.width).toBeLessThan(viewport.width);
    expect(narrow.height).toBeGreaterThan(100);
  } finally {
    await page.close();
  }
}, 60_000);

it('有改前改后标签的视频仍完整显示播放器控件', async () => {
  const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
  try {
    await page.goto(`${baseUrl}gallery/media-preview.html?scheme=dark`);
    const card = page.locator('[data-media-inline-versions-fixture]');
    await card.locator('[data-session-file-card]').click();
    await card.locator('[data-inline-file-state="expanded"]').waitFor();
    await card.locator('[data-inline-file-version="after"]').click();
    await card.locator('[data-preview-media-state="ready"]').waitFor();
    const bounds = await card.evaluate((element) => {
      const body = element.querySelector('[data-inline-file-body]');
      const media = element.querySelector('[data-preview-media]');
      if (body === null || media === null) {
        throw new Error('播放器未挂载');
      }
      return {
        bodyBottom: body.getBoundingClientRect().bottom,
        mediaBottom: media.getBoundingClientRect().bottom,
      };
    });
    expect(bounds.mediaBottom).toBeLessThanOrEqual(bounds.bodyBottom);
    const controls = card.locator('.xgplayer-controls');
    await card.locator('video').evaluate((element) => {
      (element as HTMLVideoElement).playbackRate = 0.1;
    });
    await card.locator('xg-start').click();
    await page.waitForFunction(
      () =>
        ((
          document.querySelector(
            '[data-media-inline-versions-fixture] video',
          ) as HTMLVideoElement | null
        )?.currentTime ?? 0) > 0,
    );
    const playerBox = await card.locator('.xgplayer').boundingBox();
    if (playerBox === null) {
      throw new Error('播放器不可见');
    }
    await page.mouse.move(playerBox.x + 40, playerBox.y + playerBox.height - 16);
    await controls.waitFor({ state: 'visible' });
    const controlBounds = await controls.evaluate((element) => {
      const bounds = element.getBoundingClientRect();
      const media = element.closest('[data-preview-media]')?.getBoundingClientRect();
      return {
        height: bounds.height,
        bottom: bounds.bottom,
        mediaBottom: media?.bottom ?? 0,
        visible: getComputedStyle(element).visibility,
      };
    });
    expect(controlBounds.height).toBeGreaterThan(0);
    expect(controlBounds.bottom).toBeLessThanOrEqual(controlBounds.mediaBottom);
    expect(controlBounds.visible).toBe('visible');
    await card.locator('.xgplayer-play').click();
    expect(
      await card.locator('video').evaluate((element) => (element as HTMLVideoElement).paused),
    ).toBe(true);
    if (process.env.CAPTURE_INLINE_MEDIA === '1') {
      await card.screenshot({
        path: path.resolve(
          root,
          '../../openspec/changes/topos-inline-media-preview/assets/implementation-versions-dark.png',
        ),
      });
    }
  } finally {
    await page.close();
  }
}, 60_000);

it('窄窗带版本标签的音频失败后仍能读到完整处理路径', async () => {
  const page = await browser.newPage({ viewport: { width: 430, height: 900 } });
  try {
    await page.goto(`${baseUrl}gallery/media-preview.html?scheme=dark`);
    const card = page.locator('[data-media-inline-audio-versions-fixture]');
    await card.locator('[data-session-file-card]').click();
    await card.locator('[data-inline-file-version="after"]').click();
    await card.locator('[data-preview-media-state="ready"]').waitFor();
    await card
      .locator('audio')
      .evaluate((element) => element.dispatchEvent(new Event('error', { bubbles: true })));
    await card.locator('[data-preview-media-state="failed"]').waitFor();
    const status = card.locator('[data-preview-next-step]').locator('..');
    const initial = await status.evaluate((element) => {
      const first = element.querySelector('p');
      return {
        statusTop: element.getBoundingClientRect().top,
        firstTop: first?.getBoundingClientRect().top ?? 0,
      };
    });
    expect(initial.firstTop).toBeGreaterThanOrEqual(initial.statusTop);
    const bottom = await status.evaluate((element) => {
      element.scrollTop = element.scrollHeight;
      return {
        statusBottom: element.getBoundingClientRect().bottom,
        recoveryBottom:
          element.querySelector('[data-preview-next-step]')?.getBoundingClientRect().bottom ?? 0,
      };
    });
    expect(bottom.recoveryBottom).toBeLessThanOrEqual(bottom.statusBottom);
    if (process.env.CAPTURE_INLINE_MEDIA === '1') {
      await card.screenshot({
        path: path.resolve(
          root,
          '../../openspec/changes/topos-inline-media-preview/assets/implementation-audio-error-narrow.png',
        ),
      });
    }
  } finally {
    await page.close();
  }
}, 60_000);

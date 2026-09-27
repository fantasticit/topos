import path from 'node:path';
import { fileURLToPath } from 'node:url';

import react from '@vitejs/plugin-react';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { expect, it } from 'vitest';

import { TEST_ALIAS } from '@/../vitest.alias.js';
import { BUILT_IN_ANIMATED_PETS } from '@/features/preferences/model/index.js';

it('透明视频槽预解码后切换，旧槽结束事件不会抢回状态', async () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../..');
  const server = await createServer({
    root,
    configFile: false,
    plugins: [react()],
    resolve: { alias: { ...TEST_ALIAS } },
    server: { host: '127.0.0.1', port: 0 },
  });
  await server.listen();
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 500, height: 500 } });
    await page.goto(`${server.resolvedUrls?.local[0] ?? ''}test/desktop-pet-webgl.html?video=1`);
    const pet = page.locator('[data-desktop-pet]');
    const deck = page.locator('[data-pet-renderer="video-deck"]');
    const videos = deck.locator('video');
    await expect.poll(() => videos.count()).toBe(2);
    expect(await deck.locator('canvas').count()).toBe(0);
    expect(await videos.nth(0).getAttribute('src')).toBe('/test-media/run-right.webm');
    await videos.nth(0).dispatchEvent('loadeddata');
    expect(await videos.nth(0).getAttribute('data-pet-video-front')).toBe('true');

    const box = await pet.boundingBox();
    expect(box).not.toBeNull();
    await page.mouse.click(
      (box?.x ?? 0) + (box?.width ?? 0) * 0.14,
      (box?.y ?? 0) + (box?.height ?? 0) * 0.5,
    );
    await expect.poll(() => videos.nth(1).getAttribute('src')).toBe('/test-media/run-left.webm');
    expect(await videos.nth(0).getAttribute('data-pet-video-front')).toBe('true');
    expect(await videos.nth(1).getAttribute('data-pet-video-front')).toBeNull();

    await videos.nth(1).dispatchEvent('loadeddata');
    expect(await videos.nth(0).getAttribute('data-pet-video-front')).toBeNull();
    expect(await videos.nth(1).getAttribute('data-pet-video-front')).toBe('true');
    expect(await videos.nth(0).evaluate((node) => getComputedStyle(node).transitionDuration)).toBe(
      '0s',
    );
    await videos.nth(0).dispatchEvent('ended');
    expect(await pet.getAttribute('data-desktop-pet')).toBe('run-left');
    await videos.nth(1).dispatchEvent('ended');
    await expect.poll(() => pet.getAttribute('data-desktop-pet')).toBe('curious');

    const surfaces = await page.evaluate(() =>
      ['[data-pet-renderer="video-deck"]', 'video'].map((selector) => {
        const node = document.querySelector(selector) as HTMLElement;
        return getComputedStyle(node).backgroundColor;
      }),
    );
    expect(surfaces).toEqual(['rgba(0, 0, 0, 0)', 'rgba(0, 0, 0, 0)']);
  } finally {
    await browser.close();
    await server.close();
  }
}, 30_000);

it('内置宠物使用真实透明 WebM 播放，速度在上一版基础上再慢一倍', async () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../..');
  const server = await createServer({
    root,
    configFile: false,
    plugins: [react()],
    resolve: { alias: { ...TEST_ALIAS } },
    server: { host: '127.0.0.1', port: 0 },
  });
  await server.listen();
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 500, height: 500 } });
    await page.goto(
      `${server.resolvedUrls?.local[0] ?? ''}test/desktop-pet-webgl.html?nativevideo=1&pet=nocturne-catgirl`,
    );
    const deck = page.locator('[data-pet-renderer="video-deck"]');
    const videos = deck.locator('video');
    await expect.poll(() => videos.count()).toBe(2);
    await expect
      .poll(() =>
        videos.evaluateAll((nodes) =>
          nodes.some(
            (node) => (node as HTMLVideoElement).readyState >= HTMLMediaElement.HAVE_CURRENT_DATA,
          ),
        ),
      )
      .toBe(true);
    const front = deck.locator('video[data-pet-video-front="true"]');
    await expect.poll(() => front.count()).toBe(1);
    expect(await front.evaluate((node) => (node as HTMLVideoElement).playbackRate)).toBe(0.25);
    expect(
      await front.evaluate((node) => ({
        width: (node as HTMLVideoElement).videoWidth,
        height: (node as HTMLVideoElement).videoHeight,
        background: getComputedStyle(node).backgroundColor,
      })),
    ).toEqual({ width: 384, height: 416, background: 'rgba(0, 0, 0, 0)' });
    const alpha = await front.evaluate((node) => {
      const video = node as HTMLVideoElement;
      const canvas = document.createElement('canvas');
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      const context = canvas.getContext('2d', { willReadFrequently: true });
      context?.drawImage(video, 0, 0);
      const pixels = context?.getImageData(0, 0, canvas.width, canvas.height).data ?? [];
      let visible = 0;
      for (let offset = 3; offset < pixels.length; offset += 4) {
        visible += (pixels[offset] ?? 0) > 16 ? 1 : 0;
      }
      return {
        corner: [pixels[3], pixels[(canvas.width - 1) * 4 + 3]],
        visible,
      };
    });
    expect(alpha.corner).toEqual([0, 0]);
    expect(alpha.visible).toBeGreaterThan(1_000);
    expect(await deck.locator('canvas').count()).toBe(0);

    for (const pet of BUILT_IN_ANIMATED_PETS) {
      await page.goto(
        `${server.resolvedUrls?.local[0] ?? ''}test/desktop-pet-webgl.html?nativevideo=1&pet=${pet.id}`,
      );
      const current = page.locator('video[data-pet-video-front="true"]');
      await expect
        .poll(
          () =>
            current
              .count()
              .then(async (count) =>
                count === 1 ? current.evaluate((node) => (node as HTMLVideoElement).readyState) : 0,
              ),
          { timeout: 10_000, message: `${pet.id} 的动作视频没有解码` },
        )
        .toBeGreaterThanOrEqual(2);
      expect(await page.locator('[data-pet-id]').getAttribute('data-pet-id')).toBe(pet.id);
      expect(await page.locator('[data-pet-renderer="video-deck"] video').count()).toBe(2);
      expect(
        await current.evaluate((node) => ({
          width: (node as HTMLVideoElement).videoWidth,
          height: (node as HTMLVideoElement).videoHeight,
          playbackRate: (node as HTMLVideoElement).playbackRate,
        })),
      ).toEqual({ width: 384, height: 416, playbackRate: 0.25 });

      for (const action of pet.videoMotion?.actions ?? []) {
        const decoded = await page.evaluate(
          async ({ id, row }) => {
            const video = document.createElement('video');
            video.muted = true;
            video.preload = 'auto';
            video.src = `/src/assets/pets/video/${id}/row-${String(row)}.webm`;
            await new Promise<void>((resolve, reject) => {
              video.onloadeddata = () => resolve();
              video.onerror = () => reject(new Error(`视频解码失败：${video.src}`));
              video.load();
            });
            const canvas = document.createElement('canvas');
            canvas.width = video.videoWidth;
            canvas.height = video.videoHeight;
            const context = canvas.getContext('2d', { willReadFrequently: true });
            context?.drawImage(video, 0, 0);
            const pixels = context?.getImageData(0, 0, canvas.width, canvas.height).data ?? [];
            const cornerOffsets = [
              3,
              (canvas.width - 1) * 4 + 3,
              (canvas.height - 1) * canvas.width * 4 + 3,
              (canvas.height * canvas.width - 1) * 4 + 3,
            ];
            let visible = 0;
            for (let offset = 3; offset < pixels.length; offset += 4) {
              visible += (pixels[offset] ?? 0) > 16 ? 1 : 0;
            }
            return {
              width: video.videoWidth,
              height: video.videoHeight,
              duration: video.duration,
              corners: cornerOffsets.map((offset) => pixels[offset]),
              visible,
            };
          },
          { id: pet.id, row: action.row },
        );
        expect(decoded.width, `${pet.id}/${action.id} 宽度`).toBe(384);
        expect(decoded.height, `${pet.id}/${action.id} 高度`).toBe(416);
        expect(decoded.duration, `${pet.id}/${action.id} 时长`).toBeGreaterThanOrEqual(0.5);
        expect(decoded.duration, `${pet.id}/${action.id} 时长`).toBeLessThanOrEqual(1.2);
        expect(decoded.corners, `${pet.id}/${action.id} 透明角`).toEqual([0, 0, 0, 0]);
        expect(decoded.visible, `${pet.id}/${action.id} 可见人物像素`).toBeGreaterThan(4_000);
      }
    }
  } finally {
    await browser.close();
    await server.close();
  }
}, 120_000);

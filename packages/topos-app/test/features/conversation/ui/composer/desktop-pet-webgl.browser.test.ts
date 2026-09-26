import path from 'node:path';
import { fileURLToPath } from 'node:url';

import react from '@vitejs/plugin-react';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { expect, it } from 'vitest';

import { TEST_ALIAS } from '@/../vitest.alias.js';

it('活动桌宠在透明 WebGL 画布中只加载当前动作条带', async () => {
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
    const imageRequests: string[] = [];
    page.on('request', (request) => {
      if (request.resourceType() === 'image' && request.url().includes('/smooth/')) {
        imageRequests.push(request.url());
      }
    });
    await page.goto(`${server.resolvedUrls?.local[0] ?? ''}test/desktop-pet-webgl.html`);
    const canvas = page.locator('[data-pet-renderer="webgl"]');
    await expect
      .poll(() => canvas.getAttribute('data-pet-ready'), { timeout: 15_000 })
      .toBe('true');

    expect(await canvas.getAttribute('data-pet-source')).toContain('/row-7.webp');
    expect(imageRequests).toHaveLength(1);
    expect(imageRequests[0]).toContain('/row-7.webp');
    expect(await canvas.evaluate((node) => node.getContext('webgl') !== null)).toBe(true);
    const surface = await canvas.evaluate((node) => ({
      width: node.width,
      height: node.height,
      background: getComputedStyle(node).backgroundColor,
    }));
    expect(surface.width).toBeGreaterThanOrEqual(192);
    expect(surface.height).toBeGreaterThanOrEqual(192);
    expect(surface.background).toBe('rgba(0, 0, 0, 0)');

    const fallback = page.locator('[data-pet-renderer="dom-fallback"]');
    expect(await fallback.getAttribute('data-pet-hidden')).toBe('true');
    await canvas.evaluate((node) =>
      node.dispatchEvent(new Event('webglcontextlost', { cancelable: true })),
    );
    await expect.poll(() => canvas.getAttribute('data-pet-ready')).toBe('false');
    expect(await fallback.getAttribute('data-pet-hidden')).toBeNull();
    await canvas.evaluate((node) => node.dispatchEvent(new Event('webglcontextrestored')));
    await expect
      .poll(() => canvas.getAttribute('data-pet-ready'), { timeout: 15_000 })
      .toBe('true');
    await page.close();

    const userPage = await browser.newPage({
      viewport: { width: 500, height: 500 },
      reducedMotion: 'reduce',
    });
    await userPage.goto(`${server.resolvedUrls?.local[0] ?? ''}test/desktop-pet-webgl.html?user=1`);
    const userCanvas = userPage.locator('[data-pet-renderer="webgl"]');
    await expect
      .poll(() => userCanvas.getAttribute('data-pet-ready'), { timeout: 15_000 })
      .toBe('true');
    const orientation = await userCanvas.evaluate(async (node) => {
      const gl = node.getContext('webgl') as WebGLRenderingContext;
      const actual = new Uint8Array(node.width * node.height * 4);
      gl.readPixels(0, 0, node.width, node.height, gl.RGBA, gl.UNSIGNED_BYTE, actual);
      const image = new Image();
      image.src = node.dataset.petSource ?? '';
      await image.decode();
      const expectedCanvas = new OffscreenCanvas(node.width, node.height);
      const context = expectedCanvas.getContext('2d') as OffscreenCanvasRenderingContext2D;
      context.drawImage(image, 0, 7 * 208, 192, 208, 0, 0, node.width, node.height);
      const expected = context.getImageData(0, 0, node.width, node.height).data;
      let normal = 0;
      let flipped = 0;
      for (let y = 0; y < node.height; y += 4) {
        for (let x = 0; x < node.width; x += 4) {
          const webgl = ((node.height - 1 - y) * node.width + x) * 4 + 3;
          const topDown = (y * node.width + x) * 4 + 3;
          const upsideDown = ((node.height - 1 - y) * node.width + x) * 4 + 3;
          normal += Math.abs(actual[webgl] - expected[topDown]);
          flipped += Math.abs(actual[webgl] - expected[upsideDown]);
        }
      }
      return { normal, flipped };
    });
    expect(orientation.normal).toBeLessThan(orientation.flipped);
    await userPage.close();
  } finally {
    await browser.close();
    await server.close();
  }
}, 180_000);

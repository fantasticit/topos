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
    await page.addInitScript(() => {
      const original = WebGLRenderingContext.prototype.drawArrays;
      Object.defineProperty(window, '__petDrawCount', { value: 0, writable: true });
      WebGLRenderingContext.prototype.drawArrays = function (...args) {
        (window as typeof window & { __petDrawCount: number }).__petDrawCount += 1;
        return original.apply(this, args);
      };
    });
    const imageRequests: string[] = [];
    page.on('request', (request) => {
      if (request.resourceType() === 'image' && request.url().includes('/smooth/')) {
        imageRequests.push(request.url());
      }
    });
    await page.goto(`${server.resolvedUrls?.local[0] ?? ''}test/desktop-pet-webgl.html?tiled=1`);
    const canvas = page.locator('[data-pet-renderer="webgl"]');
    await expect
      .poll(() => canvas.getAttribute('data-pet-ready'), { timeout: 15_000 })
      .toBe('true');

    expect(await canvas.getAttribute('data-pet-source')).toContain('/row-7.webp');
    expect(await canvas.getAttribute('data-pet-frame-interpolation')).toBe('true');
    await page.evaluate(() => {
      (window as typeof window & { __petDrawCount: number }).__petDrawCount = 0;
    });
    await page.waitForTimeout(220);
    expect(
      await page.evaluate(
        () => (window as typeof window & { __petDrawCount: number }).__petDrawCount,
      ),
    ).toBeGreaterThan(6);
    expect(imageRequests).toHaveLength(1);
    expect(imageRequests[0]).toContain('/row-7.webp');
    expect(
      await canvas.evaluate((node) => (node as HTMLCanvasElement).getContext('webgl') !== null),
    ).toBe(true);
    const surface = await canvas.evaluate((node) => {
      const canvasNode = node as HTMLCanvasElement;
      return {
        width: canvasNode.width,
        height: canvasNode.height,
        background: getComputedStyle(canvasNode).backgroundColor,
      };
    });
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

    const smoothPage = await browser.newPage({ viewport: { width: 500, height: 500 } });
    await smoothPage.addInitScript(() => {
      const original = WebGLRenderingContext.prototype.drawArrays;
      Object.defineProperty(window, '__petDrawCount', { value: 0, writable: true });
      WebGLRenderingContext.prototype.drawArrays = function (...args) {
        (window as typeof window & { __petDrawCount: number }).__petDrawCount += 1;
        return original.apply(this, args);
      };
    });
    await smoothPage.goto(`${server.resolvedUrls?.local[0] ?? ''}test/desktop-pet-webgl.html?hd=1`);
    const smoothCanvas = smoothPage.locator('[data-pet-renderer="webgl"]');
    await expect
      .poll(() => smoothCanvas.getAttribute('data-pet-ready'), { timeout: 15_000 })
      .toBe('true');
    expect(await smoothCanvas.getAttribute('data-pet-frame-interpolation')).toBe('true');
    await smoothPage.evaluate(() => {
      (window as typeof window & { __petDrawCount: number }).__petDrawCount = 0;
    });
    await smoothPage.waitForTimeout(220);
    expect(
      await smoothPage.evaluate(
        () => (window as typeof window & { __petDrawCount: number }).__petDrawCount,
      ),
    ).toBeGreaterThan(6);
    await expect
      .poll(async () =>
        smoothCanvas.evaluate((node) => {
          const gl = (node as HTMLCanvasElement).getContext('webgl') as WebGLRenderingContext;
          const program = gl.getParameter(gl.CURRENT_PROGRAM) as WebGLProgram;
          const mixLocation = gl.getUniformLocation(program, 'u_mix');
          const currentLocation = gl.getUniformLocation(program, 'u_offset');
          const nextLocation = gl.getUniformLocation(program, 'u_next_offset');
          if (mixLocation === null || currentLocation === null || nextLocation === null) {
            return false;
          }
          const progress = gl.getUniform(program, mixLocation) as number;
          const current = gl.getUniform(program, currentLocation) as Float32Array;
          const next = gl.getUniform(program, nextLocation) as Float32Array;
          return progress > 0.05 && progress < 0.95 && current[0] !== next[0];
        }),
      )
      .toBe(true);
    const interpolatedRgba = await smoothPage.evaluate(() => window.__probePetInterpolatedRgba());
    expect(interpolatedRgba[0]).toBeGreaterThanOrEqual(24);
    expect(interpolatedRgba[0]).toBeLessThanOrEqual(40);
    expect(interpolatedRgba[1]).toBe(0);
    expect(interpolatedRgba[2]).toBeGreaterThanOrEqual(88);
    expect(interpolatedRgba[2]).toBeLessThanOrEqual(104);
    expect(interpolatedRgba[3]).toBeGreaterThanOrEqual(120);
    expect(interpolatedRgba[3]).toBeLessThanOrEqual(136);
    await smoothPage.close();

    const limitedPage = await browser.newPage({ viewport: { width: 500, height: 500 } });
    await limitedPage.addInitScript(() => {
      const getParameter = WebGLRenderingContext.prototype.getParameter;
      WebGLRenderingContext.prototype.getParameter = function getLimitedParameter(pname) {
        if (pname === this.MAX_TEXTURE_SIZE) {
          return 4_096;
        }
        return getParameter.call(this, pname) as unknown;
      };
    });
    const limitedRequests: string[] = [];
    limitedPage.on('request', (request) => {
      if (request.resourceType() === 'image') {
        limitedRequests.push(request.url());
      }
    });
    await limitedPage.goto(
      `${server.resolvedUrls?.local[0] ?? ''}test/desktop-pet-webgl.html?tiled=1`,
    );
    const limitedCanvas = limitedPage.locator('[data-pet-renderer="webgl"]');
    await expect
      .poll(() => limitedCanvas.getAttribute('data-pet-ready'), { timeout: 15_000 })
      .toBe('true');
    expect(await limitedCanvas.getAttribute('data-pet-error')).toBeNull();
    expect(
      await limitedCanvas.evaluate((node) => {
        const gl = (node as HTMLCanvasElement).getContext('webgl') as WebGLRenderingContext;
        return gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
      }),
    ).toBe(4_096);
    expect(limitedRequests.some((url) => url.includes('/smooth/'))).toBe(true);
    expect(
      limitedRequests.some(
        (url) => url.includes('/pets/obsidian-secretary.webp') && !url.includes('/smooth/'),
      ),
    ).toBe(true);
    const limitedFallback = limitedPage.locator('[data-pet-renderer="dom-fallback"]');
    expect(await limitedFallback.getAttribute('data-pet-hidden')).toBe('true');
    expect(await limitedFallback.getAttribute('style')).toContain('obsidian-secretary');
    await limitedPage.close();

    const userPage = await browser.newPage({
      viewport: { width: 500, height: 500 },
      reducedMotion: 'reduce',
    });
    await userPage.goto(
      `${server.resolvedUrls?.local[0] ?? ''}test/desktop-pet-webgl.html?user=1&hd=1`,
    );
    const userCanvas = userPage.locator('[data-pet-renderer="webgl"]');
    await expect
      .poll(() => userCanvas.getAttribute('data-pet-ready'), { timeout: 15_000 })
      .toBe('true');
    const orientation = await userCanvas.evaluate(async (node) => {
      const canvasNode = node as HTMLCanvasElement;
      const gl = canvasNode.getContext('webgl') as WebGLRenderingContext;
      const actual = new Uint8Array(canvasNode.width * canvasNode.height * 4);
      gl.readPixels(0, 0, canvasNode.width, canvasNode.height, gl.RGBA, gl.UNSIGNED_BYTE, actual);
      const image = new Image();
      image.src = canvasNode.dataset.petSource ?? '';
      await image.decode();
      const expectedCanvas = new OffscreenCanvas(canvasNode.width, canvasNode.height);
      const context = expectedCanvas.getContext('2d') as OffscreenCanvasRenderingContext2D;
      const cellWidth = image.naturalWidth / 8;
      const cellHeight = image.naturalHeight / 11;
      context.drawImage(
        image,
        0,
        7 * cellHeight,
        cellWidth,
        cellHeight,
        0,
        0,
        canvasNode.width,
        canvasNode.height,
      );
      const expected = context.getImageData(0, 0, canvasNode.width, canvasNode.height).data;
      let normal = 0;
      let flipped = 0;
      for (let y = 0; y < canvasNode.height; y += 4) {
        for (let x = 0; x < canvasNode.width; x += 4) {
          const webgl = ((canvasNode.height - 1 - y) * canvasNode.width + x) * 4 + 3;
          const topDown = (y * canvasNode.width + x) * 4 + 3;
          const upsideDown = ((canvasNode.height - 1 - y) * canvasNode.width + x) * 4 + 3;
          normal += Math.abs((actual[webgl] ?? 0) - (expected[topDown] ?? 0));
          flipped += Math.abs((actual[webgl] ?? 0) - (expected[upsideDown] ?? 0));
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

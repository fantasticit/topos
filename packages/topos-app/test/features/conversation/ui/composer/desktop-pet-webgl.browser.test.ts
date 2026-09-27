import path from 'node:path';
import { fileURLToPath } from 'node:url';

import react from '@vitejs/plugin-react';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { expect, it } from 'vitest';

import { TEST_ALIAS } from '@/../vitest.alias.js';
import { BUILT_IN_ANIMATED_PETS } from '@/features/preferences/model/index.js';

it('活动桌宠在透明 WebGL 画布中绘制独立关键帧并在纹理受限时降级', async () => {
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
      if (request.resourceType() === 'image' && request.url().includes('/pets/')) {
        imageRequests.push(request.url());
      }
    });
    await page.goto(`${server.resolvedUrls?.local[0] ?? ''}test/desktop-pet-webgl.html?tiled=1`);
    const canvas = page.locator('[data-pet-renderer="webgl"]');
    await expect
      .poll(() => canvas.getAttribute('data-pet-ready'), { timeout: 15_000 })
      .toBe('true');

    expect(await canvas.getAttribute('data-pet-source')).toContain(
      '/pets/smooth/obsidian-secretary/row-1.webp',
    );
    expect(await canvas.getAttribute('data-pet-frame-interpolation')).toBe('false');
    expect(await canvas.getAttribute('data-pet-frame-count')).toBe('72');
    expect(Number(await canvas.getAttribute('data-pet-frame-duration'))).toBeCloseTo(1_000 / 24);
    await page.evaluate(() => {
      (window as typeof window & { __petDrawCount: number }).__petDrawCount = 0;
    });
    await page.waitForTimeout(900);
    const directDraws = await page.evaluate(
      () => (window as typeof window & { __petDrawCount: number }).__petDrawCount,
    );
    expect(directDraws).toBeGreaterThanOrEqual(18);
    expect(directDraws).toBeLessThanOrEqual(24);
    expect(
      imageRequests.some((url) => url.includes('/pets/smooth/obsidian-secretary/row-1.webp')),
    ).toBe(true);
    expect(imageRequests.some((url) => url.includes('/pets/hd/'))).toBe(false);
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
    const petChrome = await page.locator('[data-pet-standalone="true"]').evaluate((node) => {
      const style = getComputedStyle(node);
      return { background: style.backgroundColor, shadow: style.boxShadow };
    });
    expect(petChrome).toEqual({ background: 'rgba(0, 0, 0, 0)', shadow: 'none' });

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
    expect(await smoothCanvas.getAttribute('data-pet-frame-interpolation')).toBe('false');
    await smoothPage.evaluate(() => {
      (window as typeof window & { __petDrawCount: number }).__petDrawCount = 0;
    });
    await smoothPage.waitForTimeout(900);
    const hdDirectDraws = await smoothPage.evaluate(
      () => (window as typeof window & { __petDrawCount: number }).__petDrawCount,
    );
    expect(hdDirectDraws).toBeGreaterThanOrEqual(18);
    expect(hdDirectDraws).toBeLessThanOrEqual(24);
    expect(
      await smoothCanvas.evaluate((node) => {
        const gl = (node as HTMLCanvasElement).getContext('webgl') as WebGLRenderingContext;
        const program = gl.getParameter(gl.CURRENT_PROGRAM) as WebGLProgram;
        return gl.getUniformLocation(program, 'u_mix');
      }),
    ).toBeNull();
    expect(
      await smoothCanvas.evaluate((node) => {
        const gl = (node as HTMLCanvasElement).getContext('webgl') as WebGLRenderingContext;
        return {
          premultipliedUpload: gl.getParameter(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL) as boolean,
          sourceBlend: gl.getParameter(gl.BLEND_SRC_RGB) as number,
        };
      }),
    ).toEqual({ premultipliedUpload: true, sourceBlend: 1 });
    await smoothPage.close();

    const walkingPage = await browser.newPage({ viewport: { width: 500, height: 500 } });
    for (const pet of BUILT_IN_ANIMATED_PETS) {
      await walkingPage.goto(
        `${server.resolvedUrls?.local[0] ?? ''}test/desktop-pet-webgl.html?idle=1&pet=${pet.id}`,
      );
      const walkingPet = walkingPage.locator('[data-desktop-pet]');
      const walkingCanvas = walkingPage.locator('[data-pet-renderer="webgl"]');
      await expect
        .poll(() => walkingCanvas.getAttribute('data-pet-ready'), { timeout: 15_000 })
        .toBe('true');
      const box = await walkingPet.boundingBox();
      expect(box, pet.id).not.toBeNull();
      await walkingPage.mouse.click(
        (box?.x ?? 0) + (box?.width ?? 0) * 0.86,
        (box?.y ?? 0) + (box?.height ?? 0) * 0.5,
      );
      await expect.poll(() => walkingPet.getAttribute('data-desktop-pet')).toBe('run-right');
      expect(
        await walkingPage
          .locator('[data-pet-renderer="dom-fallback"]')
          .getAttribute('data-pet-sprite-row'),
        pet.id,
      ).toBe('1');
      const firstWalkFrame = await walkingCanvas.screenshot();
      await walkingPage.waitForTimeout(850);
      const secondWalkFrame = await walkingCanvas.screenshot();
      expect(firstWalkFrame.equals(secondWalkFrame), pet.id).toBe(false);
    }
    await walkingPage.close();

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
    expect(
      limitedRequests.some((url) => url.includes('/pets/smooth/obsidian-secretary/row-1.webp')),
    ).toBe(true);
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
      `${server.resolvedUrls?.local[0] ?? ''}test/desktop-pet-webgl.html?user=1&hd=1&idle=1`,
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
        0,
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
    const nocturne = BUILT_IN_ANIMATED_PETS.find((pet) => pet.id === 'nocturne-catgirl');
    expect(nocturne).toBeDefined();
    const jumpingGeometry = await userPage.evaluate(async (spritesheet) => {
      const image = new Image();
      image.src = spritesheet;
      await image.decode();
      const canvas = new OffscreenCanvas(192, 208);
      const context = canvas.getContext('2d') as OffscreenCanvasRenderingContext2D;
      const frames = [];
      for (let frame = 0; frame < 5; frame += 1) {
        context.clearRect(0, 0, 192, 208);
        context.drawImage(image, frame * 192, 4 * 208, 192, 208, 0, 0, 192, 208);
        const pixels = context.getImageData(0, 0, 192, 208).data;
        let area = 0;
        let top = 208;
        let bottom = 0;
        for (let pixel = 0; pixel < pixels.length; pixel += 4) {
          if ((pixels[pixel + 3] ?? 0) <= 16) {
            continue;
          }
          const y = Math.floor(pixel / 4 / 192);
          area += 1;
          top = Math.min(top, y);
          bottom = Math.max(bottom, y);
        }
        frames.push({ area, top, bottom });
      }
      return frames;
    }, nocturne?.spritesheet ?? '');
    const jumpingAreas = jumpingGeometry.map(({ area }) => area);
    expect(Math.max(...jumpingAreas) / Math.min(...jumpingAreas)).toBeLessThan(1.15);
    expect(jumpingGeometry[2]?.top).toBeLessThanOrEqual((jumpingGeometry[0]?.top ?? 0) - 30);
    expect(jumpingGeometry[2]?.top).toBeLessThanOrEqual((jumpingGeometry[4]?.top ?? 0) - 30);
    expect(jumpingGeometry[0]?.bottom).toBeGreaterThanOrEqual(200);
    expect(jumpingGeometry[4]?.bottom).toBeGreaterThanOrEqual(200);
    await userPage.close();

    const standalonePage = await browser.newPage({ viewport: { width: 248, height: 292 } });
    await standalonePage.goto(`${server.resolvedUrls?.local[0] ?? ''}?surface=desktop-pet`);
    await expect.poll(() => standalonePage.locator('[data-standalone-pet]').count()).toBe(1);
    const standaloneSurfaces = await standalonePage.evaluate(() => {
      const selectors = ['html', 'body', '#root', '[data-standalone-pet]', '[data-pet-standalone]'];
      return selectors.map((selector) => {
        const node = document.querySelector(selector) as HTMLElement;
        const style = getComputedStyle(node);
        return { selector, background: style.backgroundColor, shadow: style.boxShadow };
      });
    });
    expect(standaloneSurfaces).toEqual(
      standaloneSurfaces.map(({ selector }) => ({
        selector,
        background: 'rgba(0, 0, 0, 0)',
        shadow: 'none',
      })),
    );
    await standalonePage.close();
  } finally {
    await browser.close();
    await server.close();
  }
}, 180_000);

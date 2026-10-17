import { describe, expect, it } from 'vitest';

import { DocumentRenderError } from '@/errors.js';
import { decodePng } from '@/png.js';
import { createPdfRasterizer, selectPages } from '@/rasterize.js';

import { minimalPdf } from './support/fixtures.js';

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

describe('selectPages', () => {
  it('缺省取前 maxPages 页', () => {
    expect(selectPages(30, { maxPages: 20 })).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
    expect(selectPages(3, { maxPages: 20 })).toEqual([1, 2, 3]);
  });

  it('点名的页：去重、升序、略过不存在的页、不超过上限', () => {
    expect(selectPages(5, { pages: [4, 2, 2, 9, 0, 1.5], maxPages: 20 })).toEqual([2, 4]);
    expect(selectPages(50, { pages: [5, 4, 3, 2, 1], maxPages: 3 })).toEqual([1, 2, 3]);
  });
});

describe('createPdfRasterizer（真实 PDFium wasm）', () => {
  const rasterizer = createPdfRasterizer();

  it('按长边像素渲染：竖版与横版的长边都等于请求值，产物是解得开的 PNG', async () => {
    const pdf = minimalPdf([
      [612, 792],
      [792, 612],
    ]);
    const result = await rasterizer.rasterize(pdf, { maxPages: 20, longEdge: 800 });

    expect(result.totalPages).toBe(2);
    expect(result.pages.map((page) => page.page)).toEqual([1, 2]);
    const [portrait, landscape] = result.pages;
    expect(Math.max(portrait?.width ?? 0, portrait?.height ?? 0)).toBe(800);
    expect((portrait?.height ?? 0) > (portrait?.width ?? 0)).toBe(true);
    expect((landscape?.width ?? 0) > (landscape?.height ?? 0)).toBe(true);
    expect([...(portrait?.png.subarray(0, 8) ?? [])]).toEqual(PNG_MAGIC);
    const decoded = decodePng(portrait?.png ?? new Uint8Array());
    expect(decoded?.width).toBe(portrait?.width);
    // 页面左下角画了实心黑块：像素里必须有接近黑色的点（BGRA→RGBA 不出错时 R≈G≈B≈0）。
    const pixels = decoded?.pixels ?? new Uint8Array();
    let dark = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      if ((pixels[i] ?? 255) < 30 && (pixels[i + 1] ?? 255) < 30 && (pixels[i + 2] ?? 255) < 30) {
        dark += 1;
      }
    }
    expect(dark).toBeGreaterThan(1000);
  });

  it('只渲染点名的页', async () => {
    const pdf = minimalPdf([
      [100, 100],
      [100, 100],
      [100, 100],
    ]);
    const result = await rasterizer.rasterize(pdf, { pages: [3], maxPages: 20, longEdge: 200 });

    expect(result.totalPages).toBe(3);
    expect(result.pages.map((page) => page.page)).toEqual([3]);
    expect(await rasterizer.countPages(pdf)).toBe(3);
  });

  it('不是 PDF 时抛 invalid-pdf', async () => {
    const failure = await rasterizer
      .rasterize(new TextEncoder().encode('not a pdf'), { maxPages: 1, longEdge: 100 })
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(DocumentRenderError);
    expect((failure as DocumentRenderError).code).toBe('invalid-pdf');
  });
});

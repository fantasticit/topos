/**
 * PDF → 每页 PNG，进程内用 PDFium 的 wasm 构建（栅格化：`@hyzyla/pdfium`）。
 *
 * 不选 `pdfjs-dist + canvas`：canvas 是原生模块，要按目标三元组取料，正撞桌面打包那几条
 * 「装得上、起不来」的教训。wasm 与平台无关。
 *
 * 尺寸按**长边像素**给（缺省 1568）：识图模型在意的是长边，DPI 对 A4 与 16:9 页面给出的像素
 * 差得很多。PDFium 出的是 BGRA，这里换成 RGBA 再交 `encodePng`。
 */
import { PDFiumLibrary } from '@hyzyla/pdfium';

import { DocumentRenderError } from './errors.js';
import { encodePng } from './png.js';

export interface RasterizedPage {
  /** 从 1 起。 */
  readonly page: number;
  readonly width: number;
  readonly height: number;
  readonly png: Uint8Array;
}

export interface RasterizeRequest {
  /** 要哪几页（从 1 起）；缺省为前 `maxPages` 页。超出总页数的页码被略过。 */
  readonly pages?: readonly number[] | undefined;
  readonly maxPages: number;
  readonly longEdge: number;
}

export interface PdfRasterizer {
  /** 只数页，不渲染。 */
  countPages(pdf: Uint8Array): Promise<number>;
  rasterize(
    pdf: Uint8Array,
    request: RasterizeRequest,
  ): Promise<{ readonly totalPages: number; readonly pages: readonly RasterizedPage[] }>;
}

/** 选出实际要渲染的页码：去重、升序、只留存在的页。 */
export function selectPages(
  totalPages: number,
  request: Omit<RasterizeRequest, 'longEdge'>,
): number[] {
  if (request.pages === undefined) {
    return Array.from({ length: Math.min(totalPages, request.maxPages) }, (_, index) => index + 1);
  }
  return [...new Set(request.pages)]
    .filter((page) => Number.isInteger(page) && page >= 1 && page <= totalPages)
    .sort((left, right) => left - right)
    .slice(0, request.maxPages);
}

function rgbaFromBgra(data: Uint8Array): Uint8Array {
  const out = new Uint8Array(data.length);
  for (let index = 0; index < data.length; index += 4) {
    out[index] = data[index + 2] ?? 0;
    out[index + 1] = data[index + 1] ?? 0;
    out[index + 2] = data[index] ?? 0;
    out[index + 3] = data[index + 3] ?? 255;
  }
  return out;
}

export function createPdfRasterizer(): PdfRasterizer {
  let library: Promise<PDFiumLibrary> | undefined;
  const libraryOf = (): Promise<PDFiumLibrary> => (library ??= PDFiumLibrary.init());

  async function open(pdf: Uint8Array) {
    try {
      return await (await libraryOf()).loadDocument(pdf);
    } catch (error) {
      throw new DocumentRenderError(
        'invalid-pdf',
        `PDF 无法解析：${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  return {
    async countPages(pdf) {
      const document = await open(pdf);
      try {
        return document.getPageCount();
      } finally {
        document.destroy();
      }
    },
    async rasterize(pdf, request) {
      const document = await open(pdf);
      try {
        const totalPages = document.getPageCount();
        const pages: RasterizedPage[] = [];
        for (const number of selectPages(totalPages, request)) {
          const page = document.getPage(number - 1);
          const { originalWidth, originalHeight } = page.getOriginalSize();
          const scale = request.longEdge / Math.max(originalWidth, originalHeight, 1);
          const bitmap = await page.render({ scale, render: 'bitmap' });
          pages.push({
            page: number,
            width: bitmap.width,
            height: bitmap.height,
            png: encodePng(
              { width: bitmap.width, height: bitmap.height, pixels: rgbaFromBgra(bitmap.data) },
              { level: 6 },
            ),
          });
        }
        return { totalPages, pages };
      } finally {
        document.destroy();
      }
    },
  };
}

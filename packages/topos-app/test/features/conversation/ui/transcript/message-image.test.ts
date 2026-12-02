/**
 * 消息导出图的品牌行：画布在正文之下加高一行，居中画头像与字标（亮暗取对应字标资产），
 * 图片再窄也不溢出。只断言画布尺寸、绘制调用与所用资产，不断言颜色。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { messageImageBlob } from '@/features/conversation/ui/transcript/message-image.js';
import {
  BRAND_ROW_HEIGHT,
  brandAssets,
} from '@/features/conversation/ui/transcript/message-image-brand.js';

interface Draw {
  readonly src: string;
  readonly x: number;
  readonly y: number;
  readonly width?: number | undefined;
  readonly height?: number | undefined;
}

let draws: Draw[] = [];
/** 取上下文那一刻的画布尺寸（导出先定尺寸再取上下文）。 */
let canvas: { readonly width: number; readonly height: number } | undefined;

class LoadingImage {
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  #src = '';
  get src() {
    return this.#src;
  }
  set src(value: string) {
    this.#src = value;
    queueMicrotask(() => this.onload?.());
  }
}

beforeEach(() => {
  draws = [];
  canvas = undefined;
  vi.stubGlobal('Image', LoadingImage);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (
    this: HTMLCanvasElement,
  ) {
    canvas = { width: this.width, height: this.height };
    return {
      fillStyle: '',
      fillRect: vi.fn(),
      save: vi.fn(),
      restore: vi.fn(),
      beginPath: vi.fn(),
      roundRect: vi.fn(),
      rect: vi.fn(),
      clip: vi.fn(),
      drawImage: (image: LoadingImage, x: number, y: number, width?: number, height?: number) =>
        draws.push({ src: image.src, x, y, ...(width === undefined ? {} : { width, height }) }),
    } as unknown as CanvasRenderingContext2D;
  } as never);
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done) =>
    done(new Blob(['png'], { type: 'image/png' })),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

function paper(width: number, height: number, scheme?: 'light' | 'dark') {
  const host = document.createElement('div');
  if (scheme !== undefined) {
    host.dataset['scheme'] = scheme;
  }
  const node = document.createElement('div');
  node.textContent = '正文';
  Object.defineProperty(node, 'scrollHeight', { value: height });
  node.getBoundingClientRect = () => ({ width }) as DOMRect;
  host.append(node);
  document.body.append(host);
  return node;
}

const brandDraws = () => draws.filter((draw) => !draw.src.startsWith('data:image/svg+xml'));

describe('消息导出图的品牌行', () => {
  it('画布在正文之下加高一行，正文在顶部，头像与字标都画在正文下方且水平居中', async () => {
    await messageImageBlob(paper(640, 300));
    expect(canvas?.width).toBe(640);
    expect(canvas?.height).toBe(300 + BRAND_ROW_HEIGHT);
    expect(draws[0]).toMatchObject({ x: 0, y: 0 });
    const [face, mark] = brandDraws();
    expect(face?.src).toBe(brandAssets(false).avatar);
    expect(mark?.src).toBe(brandAssets(false).wordmark);
    for (const draw of [face!, mark!]) {
      expect(draw.y).toBeGreaterThanOrEqual(300);
      expect(draw.y + draw.height!).toBeLessThanOrEqual(300 + BRAND_ROW_HEIGHT);
    }
    const left = face!.x;
    const right = mark!.x + mark!.width!;
    expect(Math.abs(left - (640 - right))).toBeLessThan(1);
  });

  it('暗色主题取暗色字标资产，亮色取亮色字标资产', async () => {
    await messageImageBlob(paper(640, 300, 'dark'));
    expect(brandDraws()[1]?.src).toBe(brandAssets(true).wordmark);
    expect(brandAssets(true).wordmark).not.toBe(brandAssets(false).wordmark);
  });

  it('图片很窄时品牌行等比缩小，不越出画布', async () => {
    await messageImageBlob(paper(100, 120));
    const [face, mark] = brandDraws();
    expect(face!.x).toBeGreaterThanOrEqual(0);
    expect(mark!.x + mark!.width!).toBeLessThanOrEqual(100);
    expect(face!.width).toBeLessThan(28);
  });
});

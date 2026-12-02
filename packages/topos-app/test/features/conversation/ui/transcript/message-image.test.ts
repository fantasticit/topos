/**
 * 消息导出图：按至少 2 倍像素绘制，正文与品牌行同一倍率；品牌行在正文之下居中，亮暗取对应字标；
 * 窄图不溢出；提问气泡的右对齐随导出带进图片。只断言画布尺寸、绘制调用、所用资产与导出结构，
 * 不断言颜色。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  exportScale,
  messageImageBlob,
} from '@/features/conversation/ui/transcript/message-image.js';
import {
  BRAND_ROW_HEIGHT,
  brandAssets,
} from '@/features/conversation/ui/transcript/message-image-brand.js';

/** 绘制落在画布像素坐标系里的位置（已乘上当时的缩放）。 */
interface Draw {
  readonly src: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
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
    let factor = 1;
    return {
      fillStyle: '',
      fillRect: vi.fn(),
      save: vi.fn(),
      restore: vi.fn(),
      beginPath: vi.fn(),
      roundRect: vi.fn(),
      rect: vi.fn(),
      clip: vi.fn(),
      scale: (x: number) => {
        factor *= x;
      },
      drawImage: (image: LoadingImage, x: number, y: number, width: number, height: number) =>
        draws.push({
          src: image.src,
          x: x * factor,
          y: y * factor,
          width: width * factor,
          height: height * factor,
        }),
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

const isContent = (draw: Draw) => draw.src.startsWith('data:image/svg+xml');
const brandDraws = () => draws.filter((draw) => !isContent(draw));

describe('导出倍率', () => {
  it('至少 2 倍；高倍屏按屏走、最多 3 倍；正文过长时降到画得下的倍率但不低于 1 倍', () => {
    expect(exportScale(640, 400, 1)).toBe(2);
    expect(exportScale(640, 400, 2.5)).toBe(2.5);
    expect(exportScale(640, 400, 4)).toBe(3);
    const long = exportScale(640, 12000, 2);
    expect(long).toBeLessThan(2);
    expect(long).toBeGreaterThanOrEqual(1);
    expect(640 * long * 12000 * long).toBeLessThanOrEqual(16_000_000 + 1);
  });
});

describe('消息导出图', () => {
  it('画布按倍率放大，正文铺满上部，品牌行同倍率画在正文下方且水平居中', async () => {
    await messageImageBlob(paper(640, 300));
    const scale = exportScale(640, 300 + BRAND_ROW_HEIGHT);
    expect(scale).toBeGreaterThanOrEqual(2);
    expect(canvas).toEqual({
      width: Math.round(640 * scale),
      height: Math.round((300 + BRAND_ROW_HEIGHT) * scale),
    });
    expect(draws.find(isContent)).toMatchObject({
      x: 0,
      y: 0,
      width: 640 * scale,
      height: 300 * scale,
    });
    const [face, mark] = brandDraws();
    expect(face?.src).toBe(brandAssets(false).avatar);
    expect(mark?.src).toBe(brandAssets(false).wordmark);
    for (const draw of [face!, mark!]) {
      expect(draw.y).toBeGreaterThanOrEqual(300 * scale);
      expect(draw.y + draw.height).toBeLessThanOrEqual(canvas!.height);
    }
    expect(Math.abs(face!.x - (canvas!.width - (mark!.x + mark!.width)))).toBeLessThan(1);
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
    expect(mark!.x + mark!.width).toBeLessThanOrEqual(canvas!.width);
  });

  it('提问气泡的右对齐与限宽（来自样式表）随导出带进图片', async () => {
    // 样式来自样式表而不是行内：导出靠复制计算样式才能带上它们。
    const sheet = document.createElement('style');
    sheet.textContent =
      '.ask { display: flex; justify-content: flex-end; } .bubble { max-width: 80%; }';
    document.head.append(sheet);
    const node = paper(640, 300);
    const ask = document.createElement('div');
    ask.className = 'ask';
    const bubble = document.createElement('div');
    bubble.className = 'bubble';
    ask.append(bubble);
    node.prepend(ask);
    await messageImageBlob(node);
    const svg = decodeURIComponent(draws.find(isContent)!.src);
    expect(svg).toContain('justify-content: flex-end');
    expect(svg).toContain('max-width: 80%');
    sheet.remove();
  });
});

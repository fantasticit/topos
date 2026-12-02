/**
 * 导出图底部的品牌行（初稿 `drafts/copy-image-brand`，用户参考图驱动，2026-12-02）：
 * 正文之后留白，居中一组「圆角方形头像 + 字标」。只复用起始页标题处那一套现有品牌资产，
 * 亮暗各取对应字标（与起始页同一取法：按根节点 `data-scheme`）。不画任何文字。
 */
import avatar from '@/assets/meyli/meyli-portrait-256.png';
import wordmarkInk from '@/assets/meyli/logos/meyli-wordmark-ink.png';
import wordmarkWhite from '@/assets/meyli/logos/meyli-wordmark-white.png';

/** 品牌行几何（CSS 像素）：正文后留白 24、头像 28、间距 10、字标宽 88（560:180）、底边 20。 */
export const BRAND_ROW = {
  gap: 24,
  avatar: 28,
  radius: 7,
  spacing: 10,
  wordmarkWidth: 88,
  wordmarkHeight: (88 * 180) / 560,
  bottom: 20,
  inset: 16,
} as const;

/** 导出图在正文之下多出的高度。 */
export const BRAND_ROW_HEIGHT = BRAND_ROW.gap + BRAND_ROW.avatar + BRAND_ROW.bottom;

const ROW_WIDTH = BRAND_ROW.avatar + BRAND_ROW.spacing + BRAND_ROW.wordmarkWidth;

export interface BrandRowLayout {
  readonly scale: number;
  readonly avatar: { readonly x: number; readonly y: number; readonly size: number };
  readonly wordmark: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  };
}

/** 居中摆放；图片比品牌行加两侧留白还窄时整行等比缩小，不溢出。 */
export function brandRowLayout(width: number, top: number): BrandRowLayout {
  const scale = Math.min(1, Math.max(0, width - 2 * BRAND_ROW.inset) / ROW_WIDTH);
  const left = (width - ROW_WIDTH * scale) / 2;
  const middle = top + BRAND_ROW.gap + BRAND_ROW.avatar / 2;
  const size = BRAND_ROW.avatar * scale;
  const height = BRAND_ROW.wordmarkHeight * scale;
  return {
    scale,
    avatar: { x: left, y: middle - size / 2, size },
    wordmark: {
      x: left + (BRAND_ROW.avatar + BRAND_ROW.spacing) * scale,
      y: middle - height / 2,
      width: BRAND_ROW.wordmarkWidth * scale,
      height,
    },
  };
}

function loadImage(src: string): Promise<HTMLImageElement> {
  const image = new window.Image();
  return new Promise((resolve, reject) => {
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('当前环境未能生成图片，请重试或复制正文。'));
    image.src = src;
  });
}

export function brandAssets(dark: boolean): { readonly avatar: string; readonly wordmark: string } {
  return { avatar, wordmark: dark ? wordmarkWhite : wordmarkInk };
}

/** 在 `top`（正文底边）之下画品牌行；`dark` 决定字标取白还是墨色。 */
export async function drawBrandRow(
  context: CanvasRenderingContext2D,
  width: number,
  top: number,
  dark: boolean,
): Promise<void> {
  const assets = brandAssets(dark);
  const [face, mark] = await Promise.all([loadImage(assets.avatar), loadImage(assets.wordmark)]);
  const layout = brandRowLayout(width, top);
  const { x, y, size } = layout.avatar;
  context.save();
  context.beginPath();
  if (typeof context.roundRect === 'function') {
    context.roundRect(x, y, size, size, BRAND_ROW.radius * layout.scale);
  } else {
    context.rect(x, y, size, size);
  }
  context.clip();
  context.drawImage(face, x, y, size, size);
  context.restore();
  const { wordmark } = layout;
  context.drawImage(mark, wordmark.x, wordmark.y, wordmark.width, wordmark.height);
}

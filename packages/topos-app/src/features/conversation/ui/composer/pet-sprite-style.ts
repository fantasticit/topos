import type { CSSProperties } from 'react';

interface SpriteSource {
  /** 8×11 图集（常规或高清）。 */
  readonly sheet: string;
  readonly columns: number;
  readonly rows: number;
  readonly row: number;
  readonly frameIndex: number;
  /** 已就绪的补帧条带：单行横向，共 `frames` 帧。 */
  readonly strip?: { readonly url: string; readonly frames: number } | undefined;
}

/**
 * v2 精灵的背景定位。每格向内多取 1px，裁掉 WebP 缩放时会混入的相邻透明格暗色 RGB；百分比
 * 定位仍把首尾格钉在两端，不改变帧注册位置。补帧条带只有一行，纵向居中即可。
 */
export function petSpriteStyle(source: SpriteSource): CSSProperties {
  const { strip } = source;
  if (strip !== undefined) {
    return {
      backgroundImage: `url(${strip.url})`,
      backgroundSize: `calc(${String(strip.frames * 100)}% + ${String(strip.frames)}px) calc(100% + 1px)`,
      backgroundPosition: `${String((source.frameIndex / (strip.frames - 1)) * 100)}% 50%`,
    };
  }
  return {
    backgroundImage: `url(${source.sheet})`,
    backgroundSize: `calc(${String(source.columns * 100)}% + ${String(source.columns)}px) calc(${String(source.rows * 100)}% + ${String(source.rows)}px)`,
    backgroundPosition: `${String((source.frameIndex / (source.columns - 1)) * 100)}% ${String((source.row / (source.rows - 1)) * 100)}%`,
  };
}

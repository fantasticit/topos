import { mediaDigest } from './media-digest.js';
import { readFile } from 'node:fs/promises';

const WALLPAPERS = [
  { id: 'morning', title: '梅莉 · 林间晨光', focalPoint: { x: 0.73, y: 0.45 } },
  { id: 'moon-forest', title: '梅莉 · 月下森林', focalPoint: { x: 0.68, y: 0.44 } },
  { id: 'afternoon', title: '梅莉 · 午后书页', focalPoint: { x: 0.7, y: 0.48 } },
  { id: 'dusk', title: '梅莉 · 暮色远行', focalPoint: { x: 0.66, y: 0.46 } },
  { id: 'rain', title: '梅莉 · 雨夜窗畔', focalPoint: { x: 0.65, y: 0.45 } },
  { id: 'tea', title: '梅莉 · 白茶花园', focalPoint: { x: 0.5, y: 0.5 } },
  { id: 'sage', title: '梅莉 · 青岚', focalPoint: { x: 0.5, y: 0.5 } },
  { id: 'sand', title: '梅莉 · 暖砂', focalPoint: { x: 0.5, y: 0.5 } },
  { id: 'night-leaf', title: '梅莉 · 墨叶', focalPoint: { x: 0.5, y: 0.5 } },
  { id: 'olive', title: '梅莉 · 山影', focalPoint: { x: 0.5, y: 0.5 } },
] as const;
export function isBundledWallpaper(id: string): boolean {
  return WALLPAPERS.some((item) => `bundled:${item.id}` === id);
}
/** 退役标识只用于兼容读取；不再作为可选资源或路径。 */
export function isRetiredWallpaper(id: string): boolean {
  return ['forest', 'cream', 'night', 'mist', 'flow'].some((key) => `bundled:${key}` === id);
}
/** 只读取随包白名单。选择器读取独立缩略图，实际背景始终读取全尺寸。 */
export async function readBundledWallpaper(id: string, previewOnly = false) {
  const item = WALLPAPERS.find((candidate) => `bundled:${candidate.id}` === id);
  if (item === undefined) {
    throw new Error('MEDIA_NOT_FOUND');
  }
  const file = `${previewOnly ? 'thumbnails/' : ''}${item.id}.webp`;
  const bytes = await readFile(new URL(`../assets/wallpapers/${file}`, import.meta.url));
  return {
    id,
    title: item.title,
    focalPoint: item.focalPoint,
    mimeType: 'image/webp',
    bytes: bytes.length,
    digest: await mediaDigest(bytes),
    removable: false,
    dataUrl: `data:image/webp;base64,${bytes.toString('base64')}`,
    posterDataUrl: undefined,
  };
}
export async function bundledWallpapers() {
  return Promise.all(
    WALLPAPERS.map(async (item) => {
      const value = await readBundledWallpaper(`bundled:${item.id}`, true);
      return {
        id: value.id,
        title: value.title,
        focalPoint: value.focalPoint,
        mimeType: value.mimeType,
        bytes: value.bytes,
        digest: value.digest,
        removable: false,
      };
    }),
  );
}

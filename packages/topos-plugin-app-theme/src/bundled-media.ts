import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

const WALLPAPERS = [
  { id: 'bundled:forest', title: '森林', file: 'forest.svg', mimeType: 'image/svg+xml' },
  { id: 'bundled:cream', title: '奶油', file: 'cream.svg', mimeType: 'image/svg+xml' },
  { id: 'bundled:night', title: '夜航', file: 'night.svg', mimeType: 'image/svg+xml' },
  { id: 'bundled:mist', title: '薄雾', file: 'mist.svg', mimeType: 'image/svg+xml' },
  { id: 'bundled:flow', title: '流动', file: 'flow.mp4', mimeType: 'video/mp4' },
] as const;
export function isBundledWallpaper(id: string): boolean {
  return WALLPAPERS.some((item) => item.id === id);
}
/** 只读取已随包分发的白名单资产，不接收路径或远程地址。 */
export async function readBundledWallpaper(id: string) {
  const item = WALLPAPERS.find((candidate) => candidate.id === id);
  if (item === undefined) {
    throw new Error('MEDIA_NOT_FOUND');
  }
  const bytes = await readFile(new URL(`../assets/wallpapers/${item.file}`, import.meta.url));
  const poster =
    item.mimeType === 'video/mp4'
      ? await readFile(new URL('../assets/wallpapers/flow-poster.jpg', import.meta.url))
      : undefined;
  return {
    id: item.id,
    title: item.title,
    mimeType: item.mimeType,
    bytes: bytes.length,
    digest: createHash('sha256').update(bytes).digest('hex'),
    removable: false,
    dataUrl: `data:${item.mimeType};base64,${bytes.toString('base64')}`,
    ...(poster === undefined
      ? {}
      : { posterDataUrl: `data:image/jpeg;base64,${poster.toString('base64')}` }),
  };
}
export async function bundledWallpapers() {
  return Promise.all(
    WALLPAPERS.map(async (item) => {
      const value = await readBundledWallpaper(item.id);
      return {
        id: value.id,
        title: value.title,
        mimeType: value.mimeType,
        bytes: value.bytes,
        digest: value.digest,
        removable: false,
      };
    }),
  );
}

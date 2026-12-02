import { catalogContribution, type PluginControlContext } from '@topos/plugin-node-api';
import { MAX_INLINE_MEDIA_BYTES } from './media-limits.js';
import { mediaOwner } from './media-control.js';
import { isBundledWallpaper, readBundledWallpaper } from './bundled-media.js';

interface BackgroundProjection {
  readonly id: string;
  readonly kind: 'none' | 'image' | 'video';
  readonly src?: string;
  readonly poster?: string | undefined;
  readonly playback: 'static' | 'dynamic';
  readonly visibility: number;
  readonly darkVisibility?: number;
  readonly blur: number;
  readonly contrastMode?: 'average';
  readonly focalPoint?: { readonly x: number; readonly y: number };
  readonly notice?: string;
}
export async function readBackgroundProjection(
  context: PluginControlContext,
): Promise<readonly BackgroundProjection[]> {
  const owner = mediaOwner(context);
  await owner.ready;
  const index = await owner.library.read();
  if (index.selectedId === null) {
    return index.selectionMode === 'override'
      ? [{ id: 'none', kind: 'none', playback: 'static', visibility: 0, blur: 0 }]
      : [];
  }
  const common = {
    id: index.selectedId,
    playback: index.playback,
    visibility: index.composition.visibility,
    ...(index.composition.darkVisibility === undefined
      ? {}
      : { darkVisibility: index.composition.darkVisibility }),
    blur: index.composition.blurPx,
  };
  if (isBundledWallpaper(index.selectedId)) {
    const asset = await readBundledWallpaper(index.selectedId);
    return [
      {
        ...common,
        kind: asset.mimeType === 'video/mp4' ? 'video' : 'image',
        contrastMode: 'average',
        src: asset.dataUrl,
        focalPoint: asset.focalPoint,
        poster: asset.posterDataUrl,
      },
    ];
  }
  const asset = index.assets.find((item) => item.id === index.selectedId);
  if (asset === undefined) {
    throw new Error('MEDIA_NOT_FOUND');
  }
  let poster: string | undefined;
  if (asset.posterId !== undefined) {
    const posterAsset = index.assets.find((item) => item.id === asset.posterId);
    if (posterAsset === undefined) {
      throw new Error('MEDIA_POSTER_REQUIRED');
    }
    poster = `data:${posterAsset.mimeType};base64,${Buffer.from(await owner.library.readBytes(posterAsset.id)).toString('base64')}`;
  }
  if (asset.kind === 'video' && asset.bytes > MAX_INLINE_MEDIA_BYTES) {
    return [
      {
        ...common,
        kind: 'image',
        contrastMode: 'average',
        src: poster!,
        playback: 'static',
        notice: '该视频超过当前可播放大小，已使用静态封面。请压缩到 16 MiB 以内后重新导入。',
      },
    ];
  }
  const bytes = await owner.library.readBytes(asset.id);
  return [
    {
      ...common,
      kind: asset.kind,
      contrastMode: 'average',
      src: `data:${asset.mimeType};base64,${Buffer.from(bytes).toString('base64')}`,
      poster,
    },
  ];
}
export const backgroundProjection = catalogContribution({ read: readBackgroundProjection });

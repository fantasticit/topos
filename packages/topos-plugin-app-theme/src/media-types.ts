import { heroMediaOf, heroMediaForExtension } from './hero-media.js';
import { isBundledWallpaper, isRetiredWallpaper } from './bundled-media.js';
export const MAX_VIDEO_BYTES = 100 * 1024 * 1024;
export interface MediaAsset {
  readonly id: string;
  readonly kind: 'image' | 'video';
  readonly displayName: string;
  readonly mimeType: string;
  readonly bytes: number;
  readonly extension: string;
  readonly posterId?: string;
}
export interface MediaIndex {
  readonly version: 1;
  readonly assets: readonly MediaAsset[];
  readonly selectedId: string | null;
  readonly selectionMode?: 'inherit' | 'override';
  readonly playback: 'static' | 'dynamic';
  readonly composition: {
    readonly visibility: number;
    readonly darkVisibility?: number;
    readonly blurPx: number;
  };
}
export const EMPTY_MEDIA: MediaIndex = Object.freeze({
  version: 1,
  assets: [],
  selectedId: null,
  playback: 'static',
  composition: { visibility: 37, darkVisibility: 27, blurPx: 0 },
});
export function mediaFormat(bytes: Uint8Array): {
  kind: 'image' | 'video';
  mimeType: string;
  extension: string;
} {
  const image = heroMediaOf(bytes);
  if (image !== undefined) {
    return { kind: 'image', mimeType: image.mediaType, extension: image.extension };
  }
  if (bytes.length >= 12 && Buffer.from(bytes.subarray(4, 8)).toString('ascii') === 'ftyp') {
    return { kind: 'video', mimeType: 'video/mp4', extension: '.mp4' };
  }
  throw new Error('MEDIA_FORMAT_UNSUPPORTED');
}
function validFormat(asset: MediaAsset): boolean {
  const image = heroMediaForExtension(asset.extension ?? '');
  return asset.kind === 'image'
    ? image !== undefined &&
        image.mediaType === asset.mimeType &&
        asset.bytes <= 6 * 1024 * 1024 &&
        asset.posterId === undefined
    : asset.kind === 'video' &&
        asset.extension === '.mp4' &&
        asset.mimeType === 'video/mp4' &&
        asset.posterId !== undefined;
}
function validAsset(asset: MediaAsset): boolean {
  return (
    asset !== null &&
    typeof asset === 'object' &&
    /^[a-f0-9]{64}$/.test(asset.id) &&
    typeof asset.displayName === 'string' &&
    asset.displayName.length <= 256 &&
    Number.isSafeInteger(asset.bytes) &&
    asset.bytes > 0 &&
    asset.bytes <= MAX_VIDEO_BYTES &&
    validFormat(asset) &&
    (asset.posterId === undefined || /^[a-f0-9]{64}$/.test(asset.posterId))
  );
}
function validSelection(row: MediaIndex): boolean {
  return (
    row.selectedId === null ||
    isBundledWallpaper(row.selectedId) ||
    isRetiredWallpaper(row.selectedId) ||
    row.assets.some((asset) => asset.id === row.selectedId)
  );
}
export function decodeMediaIndex(raw: unknown): MediaIndex {
  const row = raw as MediaIndex;
  if (
    row === null ||
    typeof row !== 'object' ||
    row.version !== 1 ||
    !Array.isArray(row.assets) ||
    !row.assets.every(validAsset) ||
    new Set(row.assets.map((a) => a.id)).size !== row.assets.length ||
    row.assets.some(
      (asset) =>
        asset.kind === 'video' &&
        !row.assets.some((poster) => poster.id === asset.posterId && poster.kind === 'image'),
    ) ||
    !validSelection(row) ||
    !['static', 'dynamic'].includes(row.playback) ||
    !validComposition(row.composition)
  ) {
    throw new Error('MEDIA_INDEX_INVALID');
  }
  return row.selectedId !== null && isRetiredWallpaper(row.selectedId)
    ? { ...row, selectedId: null, selectionMode: 'override' }
    : row;
}

function validComposition(value: MediaIndex['composition'] | undefined): boolean {
  return (
    value !== undefined &&
    Number.isFinite(value.visibility) &&
    value.visibility >= 0 &&
    value.visibility <= 100 &&
    (value.darkVisibility === undefined ||
      (Number.isFinite(value.darkVisibility) &&
        value.darkVisibility >= 0 &&
        value.darkVisibility <= 100)) &&
    Number.isFinite(value.blurPx) &&
    value.blurPx >= 0 &&
    value.blurPx <= 20
  );
}

import type { MediaAsset } from './media-types.js';
import { MAX_INLINE_MEDIA_BYTES } from './media-limits.js';
import type { createMediaLibrary } from './media-store.js';

export function decodeImportedBytes(raw: unknown, maximum = MAX_INLINE_MEDIA_BYTES): Buffer {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > Math.ceil(maximum / 3) * 4) {
    throw new Error('MEDIA_TOO_LARGE');
  }
  const bytes = Buffer.from(raw, 'base64');
  if (bytes.toString('base64') !== raw) {
    throw new Error('MEDIA_PARAMETER_INVALID');
  }
  if (bytes.length > maximum) {
    throw new Error('MEDIA_TOO_LARGE');
  }
  return bytes;
}
export async function* importedBytes(raw: unknown) {
  yield decodeImportedBytes(raw);
}
export async function readMediaResource(
  library: ReturnType<typeof createMediaLibrary>,
  id: string,
  previewOnly = false,
) {
  const index = await library.read();
  const asset = index.assets.find((item) => item.id === id);
  if (!asset) {
    throw new Error('MEDIA_NOT_FOUND');
  }
  const data = async (entry: MediaAsset) =>
    `data:${entry.mimeType};base64,${Buffer.from(await library.readBytes(entry.id)).toString('base64')}`;
  const poster = index.assets.find((entry) => entry.id === asset.posterId);
  return {
    ...asset,
    ...(asset.kind === 'video' && (previewOnly || asset.bytes > MAX_INLINE_MEDIA_BYTES)
      ? {}
      : { dataUrl: await data(asset) }),
    ...(poster === undefined ? {} : { posterDataUrl: await data(poster) }),
  };
}

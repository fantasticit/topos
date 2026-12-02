import { mediaDigest } from './media-digest.js';
import { mkdir, writeFile, rename, unlink, open, readdir } from 'node:fs/promises';
import { constants } from 'node:fs';
import { isBundledWallpaper, readBundledWallpaper } from './bundled-media.js';
import path from 'node:path';
import type { DocStore } from '@topos/core';
import { MAX_HERO_BYTES } from './store.js';
import {
  decodeMediaIndex,
  EMPTY_MEDIA,
  MAX_VIDEO_BYTES,
  mediaFormat,
  type MediaAsset,
  type MediaIndex,
} from './media-types.js';

const leases = new Map<string, Map<string, number>>();
const KEY = 'index.json';
const activeStaging = new Set<string>();
const removing = new Set<string>();
export interface MediaImportOptions {
  readonly signal?: AbortSignal;
  readonly posterId?: string;
  readonly posterBytes?: Uint8Array;
  readonly onProgress?: (loaded: number) => void;
}

export function createMediaLibrary(themesDir: string, docs: DocStore) {
  const root = path.join(themesDir, 'media', 'objects');
  let references = leases.get(root);
  if (references === undefined) {
    references = new Map();
    leases.set(root, references);
  }
  const { read, mutate } = createIndexAccess(docs);
  return {
    read,
    import: createImportAccess(root, mutate),
    ...createSelectionAccess(mutate),
    ...createReferenceAccess(root, references, read),
    remove: (id: string) => removeMedia(docs, root, references, read, id),
    recover: createRecoveryAccess(root, mutate),
  };
}

type MediaMutation = ReturnType<typeof createIndexAccess>['mutate'];

function createIndexAccess(docs: DocStore) {
  const read = async (): Promise<MediaIndex> => {
    const raw = await docs.read(KEY);
    return raw === null ? EMPTY_MEDIA : decodeMediaIndex(JSON.parse(raw));
  };
  const mutate = async <T>(
    change: (
      index: MediaIndex,
    ) => { index: MediaIndex; result: T } | Promise<{ index: MediaIndex; result: T }>,
  ): Promise<T> => {
    if (docs.runExclusive === undefined) {
      throw new Error('MEDIA_LOCK_UNAVAILABLE');
    }
    return docs.runExclusive(KEY, async () => {
      const next = await change(await read());
      await docs.write(KEY, JSON.stringify(decodeMediaIndex(next.index)));
      return next.result;
    });
  };
  return { read, mutate };
}

function createImportAccess(root: string, mutate: MediaMutation) {
  return async (
    source: AsyncIterable<Uint8Array>,
    displayName: string,
    options: MediaImportOptions = {},
  ): Promise<MediaAsset> => {
    const bytes = await collectMedia(source, options);
    const poster =
      options.posterBytes === undefined
        ? undefined
        : await assetOf(options.posterBytes, `${displayName}封面`);
    if (poster !== undefined && poster.kind !== 'image') {
      throw new Error('MEDIA_POSTER_REQUIRED');
    }
    const posterId = poster?.id ?? options.posterId;
    const asset = await assetOf(bytes, displayName, posterId);
    if (asset.kind === 'video' && posterId === undefined) {
      throw new Error('MEDIA_POSTER_REQUIRED');
    }
    const inputs =
      poster === undefined
        ? [{ asset, bytes }]
        : [
            { asset: poster, bytes: options.posterBytes! },
            { asset, bytes },
          ];
    const staged = await stageMedia(root, inputs, options.signal);
    try {
      return await mutate(async (index) => {
        options.signal?.throwIfAborted();
        const assets = [...index.assets];
        for (const input of inputs) {
          if (!assets.some((entry) => entry.id === input.asset.id)) {
            assets.push(input.asset);
          }
        }
        decodeMediaIndex({ ...index, assets });
        for (const object of staged) {
          await rename(object.file, object.target);
        }
        options.signal?.throwIfAborted();
        return {
          index: { ...index, assets },
          result: assets.find((entry) => entry.id === asset.id)!,
        };
      });
    } finally {
      await cleanStaged(staged);
    }
  };
}
async function assetOf(
  bytes: Uint8Array,
  displayName: string,
  posterId?: string,
): Promise<MediaAsset> {
  const format = mediaFormat(bytes);
  if (format.kind === 'image' && bytes.length > MAX_HERO_BYTES) {
    throw new Error('MEDIA_TOO_LARGE');
  }
  return {
    id: await mediaDigest(bytes),
    ...format,
    displayName,
    bytes: bytes.length,
    ...(posterId === undefined ? {} : { posterId }),
  };
}
interface StagedMedia {
  readonly file: string;
  readonly target: string;
}
async function stageMedia(
  root: string,
  inputs: readonly { asset: MediaAsset; bytes: Uint8Array }[],
  signal?: AbortSignal,
): Promise<readonly StagedMedia[]> {
  const staged: StagedMedia[] = [];
  try {
    await mkdir(root, { recursive: true });
    for (const input of inputs) {
      signal?.throwIfAborted();
      const file = path.join(root, `${crypto.randomUUID()}.part`);
      activeStaging.add(file);
      staged.push({ file, target: path.join(root, input.asset.id + input.asset.extension) });
      await writeFile(file, input.bytes, { mode: 0o600, flag: 'wx' });
    }
    return staged;
  } catch (cause) {
    await cleanStaged(staged);
    throw cause;
  }
}
async function cleanStaged(staged: readonly StagedMedia[]): Promise<void> {
  for (const object of staged) {
    activeStaging.delete(object.file);
    await unlink(object.file).catch(() => undefined);
  }
}

function createSelectionAccess(mutate: MediaMutation) {
  const select = async (
    id: string | null,
    playback: 'static' | 'dynamic' = 'static',
  ): Promise<MediaIndex> =>
    mutate(async (index) => {
      if (id !== null && isBundledWallpaper(id)) {
        await readBundledWallpaper(id);
      } else if (id !== null && !index.assets.some((a) => a.id === id)) {
        throw new Error('MEDIA_NOT_FOUND');
      }
      const next = { ...index, selectedId: id, playback, selectionMode: 'override' as const };
      return { index: next, result: next };
    });
  const configure = async (composition: MediaIndex['composition']): Promise<MediaIndex> =>
    mutate((index) => {
      const next = decodeMediaIndex({ ...index, composition });
      return { index: next, result: next };
    });
  const reset = async (): Promise<MediaIndex> =>
    mutate((index) => {
      const next = { ...EMPTY_MEDIA, assets: index.assets, selectionMode: 'override' as const };
      return { index: next, result: next };
    });
  return { select, configure, reset };
}

function createReferenceAccess(
  root: string,
  references: Map<string, number>,
  read: () => Promise<MediaIndex>,
) {
  const retain = (id: string): (() => void) => {
    if (removing.has(path.join(root, id))) {
      throw new Error('MEDIA_REMOVING');
    }
    references.set(id, (references.get(id) ?? 0) + 1);
    let active = true;
    return () => {
      if (active) {
        active = false;
        references.set(id, Math.max(0, (references.get(id) ?? 1) - 1));
      }
    };
  };
  const readBytes = async (id: string): Promise<Uint8Array> => {
    const release = retain(id);
    try {
      const asset = (await read()).assets.find((a) => a.id === id);
      if (asset === undefined) {
        throw new Error('MEDIA_NOT_FOUND');
      }
      const bytes = await collectMedia(localMediaSource(path.join(root, id + asset.extension)), {});
      if (bytes.length !== asset.bytes || (await mediaDigest(bytes)) !== id) {
        throw new Error('MEDIA_CONTENT_CHANGED');
      }
      return bytes;
    } finally {
      release();
    }
  };
  return { retain, readBytes };
}

function createRecoveryAccess(root: string, mutate: MediaMutation) {
  const recover = async (): Promise<void> => {
    await mutate(async (index) => {
      const keep = new Set(index.assets.map((a) => a.id + a.extension));
      const names = await readdir(root).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') {
          return [];
        }
        throw error;
      });
      for (const name of names) {
        const file = path.join(root, name);
        const owned = /^[a-f0-9-]{36}\.part$|^[a-f0-9]{64}\.(png|jpg|gif|bmp|webp|mp4)$/.test(name);
        if (owned && !keep.has(name) && !activeStaging.has(file)) {
          await unlink(file);
        }
      }
      return { index, result: undefined };
    });
  };
  return recover;
}

async function collectMedia(
  source: AsyncIterable<Uint8Array>,
  options: MediaImportOptions,
): Promise<Buffer> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const bytes of source) {
    options.signal?.throwIfAborted();
    size += bytes.byteLength;
    if (size > MAX_VIDEO_BYTES) {
      throw new Error('MEDIA_TOO_LARGE');
    }
    chunks.push(bytes);
    options.onProgress?.(size);
  }
  options.signal?.throwIfAborted();
  return Buffer.concat(chunks, size);
}

/** 本机选择器交来的普通文件；不跟随符号链接，大小与内容都从同一文件句柄读取。 */
export async function* localMediaSource(
  source: string,
  signal?: AbortSignal,
): AsyncIterable<Uint8Array> {
  const handle = await open(source, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > MAX_VIDEO_BYTES) {
      throw new Error('MEDIA_SOURCE_INVALID');
    }
    for await (const bytes of handle.createReadStream({
      autoClose: false,
      ...(signal === undefined ? {} : { signal }),
    })) {
      signal?.throwIfAborted();
      yield bytes as Buffer;
    }
  } finally {
    await handle.close();
  }
}

async function removeMedia(
  docs: DocStore,
  root: string,
  references: ReadonlyMap<string, number>,
  read: () => Promise<MediaIndex>,
  id: string,
): Promise<void> {
  if (isBundledWallpaper(id)) {
    throw new Error('MEDIA_BUNDLED_READONLY');
  }
  if (docs.runExclusive === undefined) {
    throw new Error('MEDIA_LOCK_UNAVAILABLE');
  }
  await docs.runExclusive(KEY, async () => {
    const index = await read();
    const asset = index.assets.find((a) => a.id === id);
    if ((references.get(id) ?? 0) > 0 || index.assets.some((a) => a.posterId === id)) {
      throw new Error('MEDIA_IN_USE');
    }
    const object = path.join(root, id);
    removing.add(object);
    try {
      await docs.write(
        KEY,
        JSON.stringify({
          ...index,
          selectedId: index.selectedId === id ? null : index.selectedId,
          assets: index.assets.filter((a) => a.id !== id),
        }),
      );
      if (asset !== undefined) {
        await unlink(path.join(root, asset.id + asset.extension)).catch(
          (error: NodeJS.ErrnoException) => {
            if (error.code !== 'ENOENT') {
              throw error;
            }
          },
        );
      }
    } finally {
      removing.delete(object);
    }
  });
}

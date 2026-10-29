import type { CandidateImageRef } from '../model/mention-sources.js';

export interface ImageBridge {
  call(method: string, params?: Record<string, unknown>): Promise<unknown>;
}

export interface CachedCandidateImage {
  promise: Promise<string | undefined>;
  url?: string | undefined;
}

export type CandidateImageCache = Map<string, CachedCandidateImage>;

const MAX_IMAGE_READS = 4;
const MAX_CACHED_IMAGES = 16;
const imageQueues = new WeakMap<
  CandidateImageCache,
  { active: number; waiting: Array<() => void> }
>();

function scheduleImageRead<T>(cache: CandidateImageCache, read: () => Promise<T>): Promise<T> {
  let queue = imageQueues.get(cache);
  if (queue === undefined) {
    queue = { active: 0, waiting: [] };
    imageQueues.set(cache, queue);
  }
  const current = queue;
  return new Promise<T>((resolve, reject) => {
    const start = () => {
      current.active += 1;
      void Promise.resolve()
        .then(read)
        .then(resolve, reject)
        .finally(() => {
          current.active -= 1;
          current.waiting.shift()?.();
        });
    };
    if (current.active < MAX_IMAGE_READS) {
      start();
    } else {
      current.waiting.push(start);
    }
  });
}

function trimCachedImages(cache: CandidateImageCache): void {
  const successful = [...cache].filter(([, entry]) => entry.url !== undefined);
  for (const [key] of successful.slice(0, -MAX_CACHED_IMAGES)) {
    cache.delete(key);
  }
}

export function invalidateCandidateImage(ref: CandidateImageRef, cache: CandidateImageCache): void {
  cache.delete(imageKeyOf(ref));
}

export function imageKeyOf(ref: CandidateImageRef): string {
  return JSON.stringify([ref.owner, ref.read, ref.params, ref.revision]);
}

export function cachedCandidateImage(
  ref: CandidateImageRef,
  cache: CandidateImageCache,
): string | undefined {
  const key = imageKeyOf(ref);
  const entry = cache.get(key);
  if (entry?.url !== undefined) {
    cache.delete(key);
    cache.set(key, entry);
  }
  return entry?.url;
}

const IMAGE_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/svg+xml',
  'image/webp',
  'image/gif',
]);

function dataUrlOf(value: unknown): string | undefined {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  const row = value as Record<string, unknown>;
  return typeof row.mediaType === 'string' &&
    IMAGE_TYPES.has(row.mediaType) &&
    typeof row.bytes === 'string' &&
    row.bytes !== ''
    ? `data:${row.mediaType};base64,${row.bytes}`
    : undefined;
}

/** 每个候选来源作用域独享缓存；合并飞行中的读取，失败后允许下次重试。 */
export function loadCandidateImage(
  bridge: ImageBridge,
  ref: CandidateImageRef,
  cache: CandidateImageCache,
): Promise<string | undefined> {
  const key = imageKeyOf(ref);
  const known = cache.get(key);
  if (known !== undefined) {
    if (known.url !== undefined) {
      cache.delete(key);
      cache.set(key, known);
    }
    return known.promise;
  }
  const entry: CachedCandidateImage = { promise: Promise.resolve(undefined) };
  entry.promise = scheduleImageRead(cache, () =>
    bridge.call('plugin.call', {
      pluginId: ref.owner,
      method: ref.read,
      params: ref.params,
    }),
  )
    .then(dataUrlOf)
    .catch(() => undefined)
    .then((url) => {
      if (url === undefined) {
        if (cache.get(key) === entry) {
          cache.delete(key);
        }
        return undefined;
      }
      if (cache.get(key) === entry) {
        entry.url = url;
        cache.delete(key);
        cache.set(key, entry);
        trimCachedImages(cache);
      }
      return url;
    });
  cache.set(key, entry);
  return entry.promise;
}

import type { SkillAvatarRef } from '@/platform/host/contracts/asset-listings.js';
export type { SkillAvatarRef } from '@/platform/host/contracts/asset-listings.js';

export interface SkillAvatarSource {
  readonly read: (ref: SkillAvatarRef) => Promise<unknown>;
}

const caches = new WeakMap<SkillAvatarSource, Map<string, Promise<string | null>>>();

/** 同一宿主、工作区和版本只取一次；换来源或文件版本后不复用旧头像。 */
export function loadSkillAvatar(
  source: SkillAvatarSource,
  ref: SkillAvatarRef,
): Promise<string | null> {
  let cache = caches.get(source);
  if (cache === undefined) {
    cache = new Map();
    caches.set(source, cache);
  }
  const key = JSON.stringify(ref);
  const cached = cache.get(key);
  if (cached !== undefined) {
    return cached;
  }
  const attempt = source
    .read(ref)
    .then((reply) => {
      const data = reply as { mediaType?: unknown; bytes?: unknown } | null;
      if (
        typeof data?.mediaType !== 'string' ||
        typeof data.bytes !== 'string' ||
        data.bytes === '' ||
        !/^image\/(png|jpeg|svg\+xml|webp|gif)$/.test(data.mediaType)
      ) {
        return null;
      }
      return `data:${data.mediaType};base64,${data.bytes}`;
    })
    .catch(() => null);
  cache.set(key, attempt);
  return attempt;
}

export function asSkillAvatar(value: unknown): SkillAvatarRef | undefined {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  const row = value as Record<string, unknown>;
  if (
    ![row.workspaceId, row.name, row.path, row.revision].every(
      (part) => typeof part === 'string' && part !== '',
    )
  ) {
    return undefined;
  }
  return {
    workspaceId: row.workspaceId as string,
    name: row.name as string,
    path: row.path as string,
    revision: row.revision as string,
  };
}

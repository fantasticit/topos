import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';

import { resolveWithinWorkspace, type PathResolver } from '@topos/core';
import type { SkillSource } from '@topos/plugin-skill';

import { HostError } from './errors.js';

const MEDIA_TYPES = new Map([
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.svg', 'image/svg+xml'],
  ['.webp', 'image/webp'],
  ['.gif', 'image/gif'],
]);
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;

export interface SkillAvatarRef {
  readonly workspaceId: string;
  readonly name: string;
  readonly path: string;
  readonly revision: string;
}

export interface SkillDisplay {
  readonly displayName?: string;
  readonly description?: string;
  readonly avatar?: SkillAvatarRef;
}

async function metadataOf(root: string, resolver: PathResolver): Promise<Record<string, unknown>> {
  for (const filename of ['skill.json', '_skillhub_meta.json']) {
    try {
      const file = resolveWithinWorkspace(root, filename, resolver);
      if ((await stat(file)).size > 64 * 1024) {
        continue;
      }
      const parsed: unknown = JSON.parse(await readFile(file, 'utf8'));
      if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // 展示元数据损坏不影响技能正文的可读性。
    }
  }
  return {};
}

function nonempty(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

/** 只认技能根内的图片。来源清单里的历史本机路径和远程地址均不参与解析。 */
async function imageOf(root: string, relative: string, resolver: PathResolver) {
  if (path.isAbsolute(relative) || relative.includes('\\')) {
    return undefined;
  }
  const mediaType = MEDIA_TYPES.get(path.extname(relative).toLowerCase());
  if (mediaType === undefined) {
    return undefined;
  }
  try {
    const file = resolveWithinWorkspace(root, relative, resolver);
    const info = await stat(file);
    if (!info.isFile() || info.size === 0 || info.size > MAX_IMAGE_BYTES) {
      return undefined;
    }
    const revision = createHash('sha256')
      .update(`${file}:${info.mtimeMs}:${info.size}`)
      .digest('hex');
    return { file, mediaType, revision };
  } catch {
    return undefined;
  }
}

async function avatarOf(root: string, metadata: Record<string, unknown>, resolver: PathResolver) {
  const declared = nonempty(metadata.avatar);
  const candidates =
    declared === undefined
      ? [...MEDIA_TYPES.keys()].map((extension) => `_icon${extension}`)
      : [declared];
  for (const relative of candidates) {
    const image = await imageOf(root, relative, resolver);
    if (image !== undefined) {
      return { ...image, relative };
    }
  }
  return undefined;
}

export async function skillDisplayOf(
  source: SkillSource,
  name: string,
  workspaceId: string,
  resolver: PathResolver,
): Promise<SkillDisplay> {
  const root = await source.dirOf?.(name);
  if (root == null) {
    return {};
  }
  const metadata = await metadataOf(root, resolver);
  const displayName = nonempty(metadata.displayName) ?? nonempty(metadata.name);
  const description = nonempty(metadata.description_zh) ?? nonempty(metadata.description);
  const avatar = await avatarOf(root, metadata, resolver);
  return {
    ...(displayName === undefined ? {} : { displayName }),
    ...(description === undefined ? {} : { description }),
    ...(avatar === undefined
      ? {}
      : {
          avatar: { workspaceId, name, path: avatar.relative, revision: avatar.revision },
        }),
  };
}

export async function readSkillAvatar(
  source: SkillSource,
  name: string,
  relative: string,
  resolver: PathResolver,
): Promise<{ mediaType: string; bytes: string }> {
  const root = await source.dirOf?.(name);
  const image =
    root == null ? undefined : await avatarOf(root, await metadataOf(root, resolver), resolver);
  if (image === undefined || image.relative !== relative) {
    throw new HostError(
      'ASSET_MISSING',
      '无法读取技能头像。文件可能已变更，请刷新技能目录后重试。',
    );
  }
  const bytes = await readFile(image.file);
  if (bytes.length > MAX_IMAGE_BYTES) {
    throw new HostError('INVALID_PARAMS', '技能头像超过大小限制，请使用不超过 2 MB 的图片。');
  }
  return { mediaType: image.mediaType, bytes: bytes.toString('base64') };
}

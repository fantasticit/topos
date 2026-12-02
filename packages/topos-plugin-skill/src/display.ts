import { createHash } from 'node:crypto';
import { readFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';

import { resolveWithinWorkspace, type WorkspaceContext } from '@topos/core';
import { ControlError } from '@topos/core/plugin-control';

import { createPresetSkills } from './assets.js';
import type { SkillSource } from './ports.js';
import { workspaceSkillSource } from './runtime.js';
import { USER_SKILLS_DIRNAME } from './source.js';
import { COPY_MARKER } from './document-files.js';

const MEDIA_TYPES = new Map([
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.svg', 'image/svg+xml'],
  ['.webp', 'image/webp'],
  ['.gif', 'image/gif'],
]);
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;

function nonempty(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

async function metadataOf(
  root: string,
  workspace: WorkspaceContext,
): Promise<Record<string, unknown>> {
  let copyDisplayName: string | undefined;
  for (const filename of [COPY_MARKER, 'skill.json', '_skillhub_meta.json']) {
    try {
      const file = resolveWithinWorkspace(root, filename, workspace.process.pathResolver);
      if ((await stat(file)).size > 64 * 1024) {
        continue;
      }
      const parsed: unknown = JSON.parse(await readFile(file, 'utf8'));
      if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
        const metadata = parsed as Record<string, unknown>;
        if (filename === COPY_MARKER) {
          copyDisplayName = nonempty(metadata.displayName);
          continue;
        }
        return {
          ...metadata,
          ...(copyDisplayName === undefined ? {} : { displayName: copyDisplayName }),
        };
      }
    } catch {
      // 展示元数据损坏不影响技能正文。
    }
  }
  return copyDisplayName === undefined ? {} : { displayName: copyDisplayName };
}

async function imageOf(root: string, relative: string, workspace: WorkspaceContext) {
  if (path.isAbsolute(relative) || relative.includes('\\')) {
    return undefined;
  }
  const mediaType = MEDIA_TYPES.get(path.extname(relative).toLowerCase());
  if (mediaType === undefined) {
    return undefined;
  }
  try {
    const file = resolveWithinWorkspace(root, relative, workspace.process.pathResolver);
    const info = await stat(file);
    if (!info.isFile() || info.size === 0 || info.size > MAX_IMAGE_BYTES) {
      return undefined;
    }
    const revision = createHash('sha256')
      .update(`${file}:${info.mtimeMs}:${info.size}`)
      .digest('hex');
    return { file, mediaType, relative, revision };
  } catch {
    return undefined;
  }
}

async function avatarOf(
  root: string,
  metadata: Record<string, unknown>,
  workspace: WorkspaceContext,
) {
  const declared = nonempty(metadata.avatar);
  const candidates =
    declared === undefined
      ? [...MEDIA_TYPES.keys()].map((extension) => `_icon${extension}`)
      : [declared];
  for (const relative of candidates) {
    const image = await imageOf(root, relative, workspace);
    if (image !== undefined) {
      return image;
    }
  }
  return undefined;
}

export async function skillDisplaySource(workspace: WorkspaceContext, name: string) {
  const source = workspaceSkillSource(workspace);
  const presets = createPresetSkills();
  const presetRoot = await presets.dirOf?.(name);
  const activeRoot = await source.dirOf?.(name);
  if (!presetRoot || !activeRoot) {
    return { source, preset: false };
  }
  if (activeRoot === presetRoot) {
    return { source, preset: true };
  }
  if (path.dirname(activeRoot) !== path.join(workspace.scope.dir, USER_SKILLS_DIRNAME)) {
    return { source, preset: false };
  }
  const entries = await readdir(activeRoot).catch(() => []);
  if (entries.length !== 1 || entries[0] !== 'SKILL.md') {
    return { source, preset: false };
  }
  const [body, original] = await Promise.all([source.load(name), presets.load(name)]);
  return body !== null && body === original
    ? { source: presets, preset: true }
    : { source, preset: false };
}

export async function skillDisplayOf(
  source: SkillSource,
  name: string,
  workspace: WorkspaceContext,
) {
  const root = await source.dirOf?.(name);
  if (root == null) {
    return {};
  }
  const metadata = await metadataOf(root, workspace);
  const displayName = nonempty(metadata.displayName) ?? nonempty(metadata.name);
  const description = nonempty(metadata.description_zh) ?? nonempty(metadata.description);
  const avatar = await avatarOf(root, metadata, workspace);
  return {
    ...(displayName === undefined ? {} : { displayName }),
    ...(description === undefined ? {} : { description }),
    ...(avatar === undefined
      ? {}
      : {
          avatar: {
            workspaceId: workspace.scope.workspaceId,
            name,
            path: avatar.relative,
            revision: avatar.revision,
          },
        }),
  };
}

export async function readSkillAvatar(
  source: SkillSource,
  name: string,
  relative: string,
  workspace: WorkspaceContext,
): Promise<{ mediaType: string; bytes: string }> {
  const root = await source.dirOf?.(name);
  const image =
    root == null ? undefined : await avatarOf(root, await metadataOf(root, workspace), workspace);
  if (image === undefined || image.relative !== relative) {
    throw new ControlError(
      'ASSET_MISSING',
      '无法读取技能头像。文件可能已变更，请刷新技能目录后重试。',
    );
  }
  return { mediaType: image.mediaType, bytes: (await readFile(image.file)).toString('base64') };
}

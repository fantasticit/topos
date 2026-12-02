import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
import { UPLOAD_CHUNK_BYTES } from '@topos/core/protocol';

import { MAX_SKILL_ARCHIVE_BYTES } from '../archive-upload-limits.js';
import { skillSurfaceItemsOf, type SkillSurfaceItem } from '../browser.js';

interface InstalledReply {
  readonly installed: readonly string[];
}

function installedOf(value: unknown): InstalledReply {
  const installed = (value as { readonly installed?: unknown } | null)?.installed;
  if (!Array.isArray(installed) || !installed.every((name) => typeof name === 'string')) {
    throw new Error('后台服务未返回已安装的技能列表，无法确认本次安装是否成功。');
  }
  return { installed } as InstalledReply;
}

function bodyOf(value: unknown): string {
  const body = (value as { readonly body?: unknown } | null)?.body;
  if (typeof body !== 'string') {
    throw new Error('后台服务未返回技能正文。请刷新目录后重试。');
  }
  return body;
}

function avatarDataOf(value: unknown): string | undefined {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  const row = value as Record<string, unknown>;
  return typeof row.mediaType === 'string' && typeof row.bytes === 'string'
    ? `data:${row.mediaType};base64,${row.bytes}`
    : undefined;
}

export interface SkillStateReply {
  readonly disabled: readonly string[];
  readonly error: boolean;
}

function stateOf(value: unknown): SkillStateReply {
  const row = (value ?? {}) as { readonly disabled?: unknown; readonly error?: unknown };
  return {
    disabled: Array.isArray(row.disabled)
      ? row.disabled.filter((name): name is string => typeof name === 'string')
      : [],
    error: row.error === true,
  };
}

export interface ArchiveUploadOptions {
  readonly signal: AbortSignal;
  readonly onProgress: (uploadedBytes: number) => void;
  readonly onInstalling: () => void;
}

export interface SkillSurfaceService {
  list(workspaceId: string): Promise<readonly SkillSurfaceItem[]>;
  read(workspaceId: string, name: string): Promise<string>;
  write(workspaceId: string, name: string, body: string): Promise<void>;
  /** 返回删除后重新生效的同名版本所在层；没有则为 `null`。 */
  remove(workspaceId: string, name: string): Promise<'builtin' | 'user' | null>;
  setEnabled(workspaceId: string, name: string, enabled: boolean): Promise<void>;
  /** 状态读取失败不阻断目录：由调用方按 `error` 提示。 */
  state(workspaceId: string): Promise<SkillStateReply>;
  installArchive(
    file: File,
    force: boolean,
    options?: ArchiveUploadOptions,
  ): Promise<readonly string[]>;
  installDirectory(source: string, force: boolean): Promise<readonly string[]>;
  pickDirectory(): Promise<string | undefined>;
  avatar(workspaceId: string, item: SkillSurfaceItem): Promise<string | undefined>;
  use(name: string): Promise<void>;
}

export function isAbsoluteDirectoryPath(source: string): boolean {
  return source.startsWith('/') || /^[A-Za-z]:[\\/]/u.test(source) || source.startsWith('\\\\');
}

async function base64Of(file: Blob): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const parts: string[] = [];
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    parts.push(String.fromCharCode(...bytes.subarray(offset, offset + chunkSize)));
  }
  return btoa(parts.join(''));
}

function uploadIdOf(value: unknown): string {
  const uploadId = (value as { readonly uploadId?: unknown } | null)?.uploadId;
  if (typeof uploadId !== 'string' || uploadId === '') {
    throw new Error('后台服务未能开始接收压缩包，请重试。');
  }
  return uploadId;
}

export async function sendArchiveChunks(
  client: PluginSurfaceClient,
  uploadId: string,
  file: File,
  options: ArchiveUploadOptions | undefined,
): Promise<void> {
  let index = 0;
  for (let offset = 0; offset < file.size; offset += UPLOAD_CHUNK_BYTES) {
    options?.signal.throwIfAborted();
    const end = Math.min(file.size, offset + UPLOAD_CHUNK_BYTES);
    const bytes = await base64Of(file.slice(offset, end));
    options?.signal.throwIfAborted();
    const reply = (await client.callControl('skill.archive-upload.append', {
      uploadId,
      index,
      bytes,
    })) as { readonly uploadedBytes?: unknown } | null;
    options?.signal.throwIfAborted();
    if (reply?.uploadedBytes === end) {
      options?.onProgress(end);
    }
    index += 1;
  }
}

/** 上传只生成待确认预览，确认前不安装任何副本。 */
export async function previewSkillArchive(
  client: PluginSurfaceClient,
  file: File,
  options: ArchiveUploadOptions,
) {
  options.signal.throwIfAborted();
  if (file.size < 1 || file.size > MAX_SKILL_ARCHIVE_BYTES) {
    throw new Error('压缩包大小无效或超过 256 MB 上限。');
  }
  const uploadId = uploadIdOf(
    await client.callControl('skill.archive-upload.begin', {
      name: file.name,
      size: file.size,
      force: false,
    }),
  );
  try {
    await sendArchiveChunks(client, uploadId, file, options);
    options.signal.throwIfAborted();
    options.onInstalling();
    const preview = (await client.callControl('skill.archive-upload.preview', {
      uploadId,
    })) as import('./library-client.js').ImportPreview;
    if (options.signal.aborted) {
      await client.callControl('skill.import.discard', { previewId: preview.previewId });
      options.signal.throwIfAborted();
    }
    return preview;
  } catch (error) {
    await client.callControl('skill.archive-upload.abort', { uploadId }).catch(() => undefined);
    throw error;
  }
}

export function createSkillSurfaceService(client: PluginSurfaceClient): SkillSurfaceService {
  const service: SkillSurfaceService = {
    async list(workspaceId) {
      return skillSurfaceItemsOf(await client.callControl('skill.list', { workspaceId }));
    },
    async read(workspaceId, name) {
      return bodyOf(await client.callControl('skill.read', { workspaceId, name }));
    },
    async write(workspaceId, name, body) {
      await client.callControl('skill.write', { workspaceId, name, body });
    },
    async remove(workspaceId, name) {
      const remaining = (
        (await client.callControl('skill.remove', { workspaceId, name })) as {
          readonly remaining?: unknown;
        } | null
      )?.remaining;
      return remaining === 'builtin' || remaining === 'user' ? remaining : null;
    },
    async setEnabled(workspaceId, name, enabled) {
      await client.callControl('skill.set-enabled', { workspaceId, name, enabled });
    },
    async state(workspaceId) {
      return stateOf(await client.callControl('skill.state', { workspaceId }));
    },
    async installArchive(file, force, options) {
      const signal = options?.signal;
      signal?.throwIfAborted();
      if (file.size < 1 || file.size > MAX_SKILL_ARCHIVE_BYTES) {
        throw new Error('压缩包大小无效或超过 256 MB 上限。请选择较小的压缩包后重试。');
      }
      const uploadId = uploadIdOf(
        await client.callControl('skill.archive-upload.begin', {
          name: file.name,
          size: file.size,
          force,
        }),
      );
      try {
        await sendArchiveChunks(client, uploadId, file, options);
        signal?.throwIfAborted();
        options?.onInstalling();
        return installedOf(await client.callControl('skill.archive-upload.finish', { uploadId }))
          .installed;
      } catch (error) {
        const cleanup = client.callControl('skill.archive-upload.abort', { uploadId });
        if (signal?.aborted === true && error === signal.reason) {
          await cleanup;
        } else {
          await cleanup.catch(() => undefined);
        }
        throw error;
      }
    },
    async installDirectory(source, force) {
      if (!isAbsoluteDirectoryPath(source)) {
        throw new Error('请选择本机文件夹。');
      }
      return installedOf(await client.callControl('skill.install-dir', { source, force }))
        .installed;
    },
    async pickDirectory() {
      const response = await client.call('folder.pick', {});
      const path = (response as { readonly path?: unknown } | null)?.path;
      if (path === null) {
        return undefined;
      }
      if (typeof path !== 'string' || !isAbsoluteDirectoryPath(path)) {
        throw new Error('文件夹选择器未返回有效的本机路径。请重新选择。');
      }
      return path;
    },
    async avatar(workspaceId, item) {
      return item.avatar === undefined
        ? undefined
        : avatarDataOf(
            await client.callControl('skill.avatar', {
              workspaceId,
              name: item.name,
              path: item.avatar.path,
            }),
          );
    },
    async use(name) {
      await client.call('conversation.create', { prompt: `@skill{${name}}` });
    },
  };
  return Object.freeze(service);
}

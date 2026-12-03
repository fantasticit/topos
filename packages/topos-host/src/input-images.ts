import { constants } from 'node:fs';
import { lstat, open } from 'node:fs/promises';
import path from 'node:path';
import {
  DEFAULT_UPLOADS_DIRNAME,
  DEFAULT_INLINE_IMAGE_BUDGET_BYTES,
  MAX_READ_IMAGE_BYTES,
  isSafePathSegment,
  modelImageTypeOf,
  resolveWithinWorkspace,
  type Agent,
  type MessageAttachment,
  type ResolvedModelProfile,
  type WorkspaceContext,
} from '@topos/core';
import { HostError, isHostError } from './errors.js';
import type { ToposHost } from './host.js';
import type { InputImages } from './types.js';

function isUploadPath(value: unknown): value is string {
  if (typeof value !== 'string' || !value.startsWith(`${DEFAULT_UPLOADS_DIRNAME}/`)) {
    return false;
  }
  const name = value.slice(DEFAULT_UPLOADS_DIRNAME.length + 1);
  return (
    isSafePathSegment(name) &&
    !name.includes(':') &&
    ![...name].some((char) => char.charCodeAt(0) < 32)
  );
}

export function imageAttachmentPathsOf(value: unknown): readonly string[] | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (!Array.isArray(value) || value.length > 128 || !value.every(isUploadPath)) {
    throw new HostError('INVALID_PARAMS', '图片附件引用无效。请移除图片后重新添加。');
  }
  return [...new Set(value)];
}

function unreadable(name: string): HostError {
  return new HostError('IMAGE_ATTACHMENT_INVALID', `无法读取「${name}」。请重新添加该图片。`);
}

async function authorizedFile(workspace: WorkspaceContext, upload: string): Promise<string> {
  const root = workspace.scope.root;
  const target = resolveWithinWorkspace(root, upload, workspace.process.pathResolver);
  if (target !== path.join(root, upload) || !(await lstat(target)).isFile()) {
    throw unreadable(path.basename(upload));
  }
  return target;
}

async function readAttachment(workspace: WorkspaceContext, upload: string): Promise<Buffer> {
  const name = path.basename(upload);
  try {
    const target = await authorizedFile(workspace, upload);
    const file = await open(target, constants.O_RDONLY | constants.O_NONBLOCK);
    try {
      const info = await file.stat();
      const current = await lstat(await authorizedFile(workspace, upload));
      if (!info.isFile() || info.ino !== current.ino || info.dev !== current.dev) {
        throw unreadable(name);
      }
      return await readBoundedImage(file, info.size);
    } finally {
      await file.close();
    }
  } catch (error: unknown) {
    throw isHostError(error) ? error : unreadable(name);
  }
}

async function readBoundedImage(
  file: Awaited<ReturnType<typeof open>>,
  fileSize: number,
): Promise<Buffer> {
  const bytes = Buffer.alloc(Math.min(fileSize + 1, MAX_READ_IMAGE_BYTES + 1));
  let size = 0;
  while (size < bytes.length) {
    const { bytesRead } = await file.read(bytes, size, bytes.length - size, size);
    if (bytesRead === 0) {
      break;
    }
    size += bytesRead;
  }
  return bytes.subarray(0, size);
}

function checkedImageType(upload: string, bytes: Buffer): string {
  const name = path.basename(upload);
  if (bytes.length > MAX_READ_IMAGE_BYTES) {
    throw new HostError(
      'IMAGE_ATTACHMENT_INVALID',
      `「${name}」超过 5 MiB。请缩小图片后重新添加。`,
    );
  }
  const mediaType = modelImageTypeOf(bytes);
  if (mediaType === undefined) {
    throw new HostError(
      'IMAGE_ATTACHMENT_INVALID',
      `「${name}」无法作为图片发送。请添加 PNG、JPEG 或 WebP 图片。`,
    );
  }
  return mediaType;
}

export async function prepareInputImages(
  host: ToposHost,
  sessionId: string,
  paths: readonly string[] | undefined,
  profile: ResolvedModelProfile,
): Promise<InputImages> {
  if (paths === undefined || paths.length === 0 || !profile.inputModalities.includes('image')) {
    return { ...(paths === undefined ? {} : { imageAttachmentPaths: paths }) };
  }
  const workspace = await host.workspaceOf(host.sessions.require(sessionId).workspaceId);
  const attachments: MessageAttachment[] = [];
  let total = 0;
  for (const upload of paths) {
    const bytes = await readAttachment(workspace, upload);
    const mediaType = checkedImageType(upload, bytes);
    total += bytes.length;
    if (total > DEFAULT_INLINE_IMAGE_BUDGET_BYTES) {
      throw new HostError(
        'IMAGE_ATTACHMENT_INVALID',
        '图片总大小超过 16 MiB。请移除部分图片或缩小后重新添加。',
      );
    }
    const { locator } = await workspace.process.blobs.put(bytes);
    attachments.push({ locator, mediaType });
  }
  return { imageAttachmentPaths: paths, imageAttachments: attachments };
}

/** 运行最终工具表已应用专家约束与工具裁剪。 */
export async function assertInputImageRoute(input: InputImages, agent: Agent): Promise<void> {
  if (!hasInputImages(input)) {
    return;
  }
  if (agent.toolContext.imageInput === true && (input.imageAttachments?.length ?? 0) > 0) {
    const files = await Promise.all(
      (input.imageAttachments ?? []).map(({ locator }) => agent.toolContext.blobs.stat(locator)),
    );
    if (files.some((file) => file === undefined)) {
      throw new HostError('IMAGE_ATTACHMENT_INVALID', '图片附件已失效。请重新添加图片。');
    }
    return;
  }
  if (agent.tools.some((tool) => tool.referencedInputModalities?.includes('image') === true)) {
    return;
  }
  throw new HostError(
    'IMAGE_INPUT_UNAVAILABLE',
    '当前会话无法读取图片。请选择支持图片的模型，或检查图片处理配置。',
  );
}

export function hasInputImages(input: InputImages): boolean {
  return (input.imageAttachmentPaths?.length ?? 0) > 0;
}

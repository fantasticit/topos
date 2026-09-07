import { lstat, open, realpath } from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import { HostError } from './errors.js';

const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MEDIA_TYPES: Readonly<Record<string, string>> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
  '.svg': 'image/svg+xml',
};
function invalidImage(): never {
  throw new HostError(
    'WIKI_IMAGE_INVALID',
    '图片路径或格式不受支持。请检查知识库中的原始文件后重试。',
  );
}

/** 按需读取知识库内图片，不向页面暴露本地文件路径。 */
export async function readWikiImage(workspaceRoot: string, relative: string): Promise<string> {
  const mediaType = MEDIA_TYPES[path.extname(relative).toLowerCase()];
  const parts = relative.split('/');
  if (
    mediaType === undefined ||
    parts.some((part) => part === '' || part === '.' || part === '..' || /[\\:\0]/.test(part))
  ) {
    invalidImage();
  }
  let target = await realpath(workspaceRoot);
  const segments = ['wiki', ...parts];
  for (const [index, segment] of segments.entries()) {
    target = path.join(target, segment);
    const info = await lstat(target);
    if (
      info.isSymbolicLink() ||
      (index === segments.length - 1 ? !info.isFile() : !info.isDirectory())
    ) {
      invalidImage();
    }
  }
  const file = await open(target, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const info = await file.stat();
    if (!info.isFile() || info.size > MAX_IMAGE_BYTES) {
      throw new HostError(
        'WIKI_IMAGE_LIMIT',
        '图片超过 8 MB 预览上限。请缩小图片后重试，或在本地查看。',
      );
    }
    const buffer = Buffer.alloc(info.size + 1);
    const { bytesRead } = await file.read(buffer, 0, buffer.length, 0);
    if (bytesRead !== info.size) {
      throw new HostError('WIKI_IMAGE_CHANGED', '图片在读取时发生变化。请刷新后重试。');
    }
    return `data:${mediaType};base64,${buffer.subarray(0, bytesRead).toString('base64')}`;
  } finally {
    await file.close();
  }
}

import { constants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { modelError } from './model-management-values.js';

/** 只读指定配置根内的普通文件，拒绝父目录或文件经链接逃逸。 */
export async function staticFile(
  root: string,
  name: string,
  maxBytes = 4 * 1024 * 1024,
): Promise<string | null> {
  const file = join(root, name);
  try {
    const info = await lstat(file);
    const rootInfo = await lstat(root);
    const canonicalRoot = await realpath(root);
    const canonical = await realpath(file);
    const outside = relative(canonicalRoot, canonical);
    if (
      !info.isFile() ||
      info.isSymbolicLink() ||
      rootInfo.isSymbolicLink() ||
      outside.startsWith('..')
    ) {
      return modelError('MODEL_IMPORT_READ_FAILED', '本机配置路径不是允许读取的普通文件。');
    }
    const handle = await open(
      file,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    try {
      const stat = await handle.stat();
      if (
        !stat.isFile() ||
        stat.dev !== info.dev ||
        stat.ino !== info.ino ||
        stat.size > maxBytes
      ) {
        return modelError('MODEL_IMPORT_READ_FAILED', '本机配置文件类型或大小不受支持。');
      }
      const bytes = Buffer.alloc(maxBytes + 1);
      const { bytesRead } = await handle.read(bytes, 0, bytes.length, 0);
      if (bytesRead > maxBytes) {
        return modelError('MODEL_IMPORT_READ_FAILED', '本机配置文件过大，请手动导入精简配置。');
      }
      return bytes
        .subarray(0, bytesRead)
        .toString('utf8')
        .replace(/^\uFEFF/, '');
    } finally {
      await handle.close();
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return null;
    }
    throw error;
  }
}

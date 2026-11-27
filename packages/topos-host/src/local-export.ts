import { randomUUID, createHash } from 'node:crypto';
import { link, open, unlink } from 'node:fs/promises';
import path from 'node:path';

/** 同目录临时文件加排他硬链接发布；rename会覆盖既有目标，不能用于此处。 */
export async function publishLocalExport(target: string, text: string, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const temporary = path.join(path.dirname(target), `.desktop-export-${randomUUID()}.tmp`);
  const file = await open(temporary, 'wx', 0o600);
  try {
    try {
      await file.writeFile(text, 'utf8');
      await file.sync();
    } finally {
      await file.close();
    }
    signal?.throwIfAborted();
    await link(temporary, target);
    // 发布之后不再响应取消；文件已存在，不能向调用方声称没有导出。
    return {
      path: target,
      bytes: Buffer.byteLength(text),
      sha256: createHash('sha256').update(text).digest('hex'),
      exportedAt: Date.now(),
    };
  } finally {
    await unlink(temporary).catch(() => undefined);
  }
}

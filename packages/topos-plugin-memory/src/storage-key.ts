import { MemoryError } from './types.js';

/**
 * 记录标识的 UTF-8 上限。
 *
 * 文件名使用十六进制编码，长度会翻倍。96 字节使 `id-`、`.json` 与候选接受时的
 * `proposal-` 前缀全部落在常见文件系统的 255 字节单段限制内，并为后续格式前缀留余量。
 */
export const MAX_MEMORY_ID_BYTES = 96;

export function assertMemoryId(id: string, reservedPrefixBytes = 0): void {
  const limit = MAX_MEMORY_ID_BYTES - reservedPrefixBytes;
  if (new TextEncoder().encode(id).length > limit) {
    throw new MemoryError(
      'invalid-input',
      `记忆记录标识过长。UTF-8 编码后最多允许 ${String(limit)} 字节。请缩短标识后重试。`,
    );
  }
}

/**
 * 把不透明标识映射成文件名。
 *
 * 所有输入都走同一种 UTF-8 十六进制编码；不能对“看起来安全”的标识走直通分支，
 * 否则 `!`（编码为 `21`）会与字面标识 `21` 落到同一个文件。
 */
export function memoryStorageKey(id: string): string {
  assertMemoryId(id);
  const encoded = [...new TextEncoder().encode(id)]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
  return `id-${encoded}`;
}

/**
 * 把不透明标识映射成文件名。
 *
 * 所有输入都走同一种 UTF-8 十六进制编码；不能对“看起来安全”的标识走直通分支，
 * 否则 `!`（编码为 `21`）会与字面标识 `21` 落到同一个文件。
 */
export function memoryStorageKey(id: string): string {
  const encoded = [...new TextEncoder().encode(id)]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
  return `id-${encoded}`;
}

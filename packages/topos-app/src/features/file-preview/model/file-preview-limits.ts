/** 文本预览最多解码和显示的字节数。 */
export const TEXT_PREVIEW_BYTE_LIMIT = 512 * 1024;

/** base64 每 4 个字符编 3 个字节，末尾的每个 `=` 抵掉一个。 */
export function base64ByteLengthOf(value: string): number {
  if (value === '') {
    return 0;
  }
  let padding = 0;
  if (value.endsWith('==')) {
    padding = 2;
  } else if (value.endsWith('=')) {
    padding = 1;
  }
  return Math.max(0, Math.floor(value.length / 4) * 3 - padding);
}

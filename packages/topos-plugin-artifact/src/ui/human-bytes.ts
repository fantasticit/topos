/**
 * 字节 → 人读得懂的大小。
 *
 * 资料库那一列此前摆的是原始字节（`192568`），而那一列存在的意义正是"一眼看出
 * 哪份大"——要在心里数位数就等于没有这一列。
 *
 * **进位用 1024，单位写 KB / MB / GB**：这是文件大小，与磁盘、编辑器、`ls -lh`
 * 说的是同一件事；而 KiB 那套写法认得的人远少于它救回来的精确度，这一列不是给
 * 存储工程师看的。
 */
const UNITS = ['KB', 'MB', 'GB', 'TB'] as const;
const STEP = 1024;

/**
 * **缺失与零不是一回事**：拿不到大小时给空串（那一格留白），`0` 是一份空文件。
 * 把前者显示成 `0 B` 会让人以为那份东西是空的。
 */
export function humanBytes(value: number | string | undefined): string {
  const bytes = typeof value === 'string' ? Number(value.trim()) : value;
  if (bytes === undefined || !Number.isFinite(bytes) || bytes < 0 || value === '') {
    return '';
  }
  if (bytes < STEP) {
    return `${String(Math.round(bytes))} B`;
  }
  let scaled = bytes / STEP;
  let unit = 0;
  // 顶到 TB 为止：再大就在 TB 上加，而不是退回一串裸数字。
  while (scaled >= STEP && unit < UNITS.length - 1) {
    scaled /= STEP;
    unit += 1;
  }
  return `${scaled.toFixed(1)} ${UNITS[unit] ?? 'TB'}`;
}

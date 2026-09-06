/**
 * **字节要写成人读得懂的样子。**
 *
 * 资料库那张表此前直接摆原始字节：`192568`。用户要在一列数字里比大小，得先在心里
 * 数几位——而那一列存在的意义正是"一眼看出哪份大"。
 *
 * ## 两个刻意的选择
 *
 * **进位用 1024 而不是 1000**：这是文件大小，与磁盘、编辑器、`ls -lh` 说的是同一件事。
 * 单位仍写 KB / MB / GB（不写 KiB）——那是绝大多数人认得的写法，而这一列不是给
 * 存储工程师看的。
 *
 * **不到 1 KB 的写成字节**：把 `333` 显示成 `0.3 KB` 既丢了精度也没变得更好读。
 */
import { describe, expect, it } from 'vitest';

import { humanBytes } from '@/shared/lib/human-bytes.js';

describe('可读的文件大小', () => {
  it('不到 1 KB 的直接写字节', () => {
    expect(humanBytes(0)).toBe('0 B');
    expect(humanBytes(333)).toBe('333 B');
    expect(humanBytes(1023)).toBe('1023 B');
  });

  it('按 1024 进位，到 KB / MB / GB', () => {
    expect(humanBytes(1024)).toBe('1.0 KB');
    expect(humanBytes(2392)).toBe('2.3 KB');
    expect(humanBytes(192_568)).toBe('188.1 KB');
    expect(humanBytes(1024 * 1024)).toBe('1.0 MB');
    expect(humanBytes(1024 * 1024 * 1024)).toBe('1.0 GB');
  });

  /** 大到 TB 也别退回一串裸数字——顶到 TB 为止，再大就在 TB 上加。 */
  it('超过 TB 仍用 TB 表示', () => {
    expect(humanBytes(1024 ** 4)).toBe('1.0 TB');
    expect(humanBytes(1024 ** 5)).toBe('1024.0 TB');
  });

  /**
   * **拿不到大小与"大小是 0"不是一回事**：前者该留空，后者是一份空文件。
   * 把缺失显示成 `0 B` 会让人以为那份东西是空的。
   */
  it('拿不到大小时留空', () => {
    expect(humanBytes(undefined)).toBe('');
    expect(humanBytes(Number.NaN)).toBe('');
    expect(humanBytes(-1)).toBe('');
  });

  /** 字符串形态的字节数也认——宿主那侧的 `bytes` 是字符串。 */
  it('字符串也认', () => {
    expect(humanBytes('192568')).toBe('188.1 KB');
    expect(humanBytes('')).toBe('');
    expect(humanBytes('不是数字')).toBe('');
  });
});

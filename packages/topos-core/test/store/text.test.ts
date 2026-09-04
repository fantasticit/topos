/**
 * `store/text.ts`：**编码标记不是内容**这一条，在它自己那一层立住。
 *
 * 四个接入点（`DocStore.read` / `readBootstrap` / `WorkspaceFs.readFile` / `decodeLine`）
 * 各自的用例守的是"这条路上的故障没了"；这一份守的是**这两个函数分别承诺了什么**。
 * 分开写不是重复：那三条语义——只剥开头那一个、不做全文替换、`Edit` 那条路要还得回
 * 原状——现在分散钉在三个不同的接入点上，纯函数这一层没有一处说得出它自己该立住什么，
 * 而下一个接入点该照着谁写也就没有答案。
 */
import { describe, expect, it } from 'vitest';

import { decodeText, stripBom } from '@/store/text';

const BOM = '﻿';
const bytesOf = (text: string): Uint8Array => new TextEncoder().encode(text);

describe('stripBom', () => {
  it('剥掉开头那一个', () => {
    expect(stripBom(`${BOM}{"a":1}`)).toBe('{"a":1}');
  });

  it('没有就一个字节都不动', () => {
    expect(stripBom('{"a":1}')).toBe('{"a":1}');
  });

  it('正文里的 U+FEFF 一个都不动——它在那儿是个普通字符', () => {
    // 全文替换会悄悄改掉别人的数据，而那种改动读不出来也查不到。
    expect(stripBom(`${BOM}a${BOM}b`)).toBe(`a${BOM}b`);
  });

  it('连着两个只剥一个——那样的文件本来就是坏的，第二个留着让下一层说出口', () => {
    expect(stripBom(`${BOM}${BOM}x`)).toBe(`${BOM}x`);
  });

  it('空串安全', () => {
    expect(stripBom('')).toBe('');
  });
});

describe('decodeText', () => {
  it('正文剥干净，同时说得出原文件带过 BOM', () => {
    expect(decodeText(bytesOf(`${BOM}alpha`))).toEqual({ text: 'alpha', bom: BOM });
  });

  it('没有 BOM 时那一格是空串——拼回去等于什么都没加', () => {
    const decoded = decodeText(bytesOf('alpha'));

    expect(decoded).toEqual({ text: 'alpha', bom: '' });
    expect(decoded.bom + decoded.text).toBe('alpha');
  });

  it('两半拼回去就是原文：这正是 read-modify-write 那条路的依据', () => {
    const original = `${BOM}第一行\n第二行\n`;
    const decoded = decodeText(bytesOf(original));

    expect(decoded.bom + decoded.text).toBe(original);
  });

  it('多字节字符原样解出来，不受剥离那一步影响', () => {
    // 名字要说它真正测的事：这里编出来的是一段完整合法的 UTF-8，**没有任何被截断的
    // 字节序列**。它守的是"剥掉开头那一个字符"不会顺手切坏后面的多字节字符。
    expect(decodeText(bytesOf(`${BOM}中文测试`)).text).toBe('中文测试');
  });

  it('非法字节序列按替换字符解出来——与它替代的那条旧路径逐字符一致', () => {
    /*
     * **这条不是能力，是一个如实记下来的口子。**
     *
     * 一份**无 BOM 的 GBK 文本**（正是 Windows 上最常见的那类）经这里解码，非法序列
     * 会变成 U+FFFD；而 `Edit` 是整份读、整份写回，于是一次编辑就把原文件永久损坏，
     * 全程零报错。`Read` 的 `looksBinary` 只看 NUL 字节，拦不住它。
     *
     * **它不是本次改动引入的**：`decodeText` 与它替代的 `readFile(f,'utf8')` 在这类
     * 输入上输出逐字符一致（`Buffer.from([0xEF,0xBB,0xBF,0xE4,0xB8]).toString('utf8')`
     * 与这里的结果相同）。钉住这条等价关系，是为了让"哪天有人想在这里加一层编码
     * 猜测"时，先看见这个口子本来长什么样。
     */
    const truncated = new Uint8Array([0xef, 0xbb, 0xbf, 0xe4, 0xb8]);

    expect(decodeText(truncated)).toEqual({ text: '\uFFFD', bom: BOM });
  });
});

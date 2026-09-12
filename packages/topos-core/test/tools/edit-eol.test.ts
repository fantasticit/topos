/**
 * **CRLF 文件上的 `Edit`**（`topos-windows-tool-stability` D1）。
 *
 * ## 实测形态
 *
 * Windows 上落盘的文件行尾是 `\r\n`——模型自己用 PowerShell 写出来的、从 Windows
 * 仓库检出来的、以及记事本改过的，全都是。而 `Edit` 是逐字节精确匹配
 * （`fs-edit.ts` 文件头：「不做正则、不做空白归一」），模型交上来的 `oldText`
 * 几乎总是只带 `\n`。于是**任何跨行的编辑在 CRLF 文件上必然零匹配**。
 *
 * 这不是模型的错：本仓自己的 `Grep` 就把 `\r` 从输出里剔掉了
 * （`tools/search-fs.ts`：「那个 `\r` 进了模型上下文只会变成噪声」）。**模型照着
 * `Grep` 给它的那几行原样写 `oldText`，必然对不上盘上的字节。** 两处口径不一致，
 * 而不一致的那一次不报错，只报「没找到」。
 *
 * ## 归一不是"模糊匹配"
 *
 * 那条裁决禁的是**空白归一**——它会让模型以为自己在改 A、实际改了 B。行尾不是
 * 这一类：一份**行尾一致**的文件里，`\n` 与 `\r\n` 之间是双射，换过去之后匹配到
 * 哪一段一个字都不会变。所以这条只在文件行尾一致时做；**混着两种行尾的文件不做**
 * ——那时映射真的有歧义，而这一层的规矩是判不出就不动。
 *
 * ## 对照组守着"没放宽"
 *
 * 下面每一条放行用例都配一条反面：空白仍然不归一、混行尾仍然不动、盘上其余部分
 * 的行尾一字未改。少了它们，把整份文件 `replace(/\r\n/g,'\n')` 一样能让放行那几条
 * 变绿，而那是在静默重写用户的文件。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createEditTool, createReadTool } from '@/tools';

import { makeFixture, type Fixture } from './support';

let fixture: Fixture;

const read = createReadTool();
const edit = createEditTool();

/** 同一份内容的两种行尾。**从一个源派生**，免得两份字面量哪天漂移。 */
const LINES = ['function alpha(input) {', '  return input + 1;', '}', ''];
const LF = LINES.join('\n');
const CRLF = LINES.join('\r\n');

beforeEach(() => {
  fixture = makeFixture('edit-eol');
});

afterEach(() => {
  fixture.cleanup();
});

async function editCrlf(oldText: string, newText: string, replaceAll?: boolean) {
  fixture.file('a.ts', CRLF);
  await read.execute({ path: 'a.ts' }, fixture.ctx);
  return edit.execute(
    { path: 'a.ts', oldText, newText, ...(replaceAll === undefined ? {} : { replaceAll }) },
    fixture.ctx,
  );
}

describe('CRLF 文件上，只带 \\n 的 oldText 也匹配得上', () => {
  it('跨行的 oldText 按文件的行尾对齐之后替换成功', async () => {
    const result = await editCrlf(
      'function alpha(input) {\n  return input + 1;',
      'function alpha(x) {\n  return x + 9;',
    );

    expect(result.ok).toBe(true);
    expect(fixture.disk('a.ts')).toBe(
      ['function alpha(x) {', '  return x + 9;', '}', ''].join('\r\n'),
    );
  });

  /**
   * **替换进去的那一段也要跟着对齐**，否则一次编辑就把文件改成混行尾——
   * 而混行尾的文件在用户的 diff 里整份都是改动，且下一次 `Edit` 连归一都不敢做了。
   */
  it('newText 里的换行同样对齐，不把文件改成混行尾', async () => {
    const result = await editCrlf('  return input + 1;', '  const y = input;\n  return y + 1;');

    expect(result.ok).toBe(true);
    expect(fixture.disk('a.ts')).not.toMatch(/[^\r]\n/);
  });

  /**
   * **说出来**：归一是工具替模型做的决定，静默做掉就是一次查不到的改写。
   * 断的是"这次回话提到了行尾"，不是具体措辞。
   */
  it('回话里说得出这次按行尾对齐过', async () => {
    const result = await editCrlf('function alpha(input) {\n  return input + 1;', 'x');

    expect(result.output).toMatch(/行尾/);
  });

  /** 反方向同样成立：LF 文件收到带 `\r\n` 的 oldText（模型从终端里抄来的那种）。 */
  it('LF 文件收到 CRLF 的 oldText 也对齐得上', async () => {
    fixture.file('b.ts', LF);
    await read.execute({ path: 'b.ts' }, fixture.ctx);

    const result = await edit.execute(
      { path: 'b.ts', oldText: 'function alpha(input) {\r\n  return input + 1;', newText: 'ok' },
      fixture.ctx,
    );

    expect(result.ok).toBe(true);
    expect(fixture.disk('b.ts')).toBe(['ok', '}', ''].join('\n'));
  });
});

describe('没放宽的那几条', () => {
  /**
   * **精确匹配一个字都没松**：行尾之外的空白仍然不归一。
   * 少了这一条，把归一写成"压掉所有空白差异"照样能让上面那几条变绿。
   */
  it('缩进差一个空格仍然是零匹配', async () => {
    const result = await editCrlf('function alpha(input) {\n    return input + 1;', 'x');

    expect(result.code).toBe('no-match');
    expect(fixture.disk('a.ts')).toBe(CRLF);
  });

  /**
   * **混着两种行尾的文件不做归一**：那时 `\n` → `\r\n` 不再是双射，
   * 归一会匹配到一个模型没看见的位置。判不出就不动，与本层别处同规矩。
   */
  it('混行尾的文件不归一，且拒绝那句话说得出为什么', async () => {
    fixture.file('m.ts', 'first line\r\nsecond line\nthird line\r\n');
    await read.execute({ path: 'm.ts' }, fixture.ctx);

    const result = await edit.execute(
      { path: 'm.ts', oldText: 'first line\nsecond line', newText: 'x' },
      fixture.ctx,
    );

    expect(result.code).toBe('no-match');
    expect(result.output).toMatch(/行尾/);
    expect(fixture.disk('m.ts')).toBe('first line\r\nsecond line\nthird line\r\n');
  });

  /**
   * **精确匹配得上时一个字都不许变**：归一只是零匹配之后的回退。
   * 这一条钉住"Unix 侧行为逐字未变"——那是本次改动的全部承诺范围。
   */
  it('LF 文件上的普通编辑逐字与从前相同，回话里不提行尾', async () => {
    fixture.file('c.ts', LF);
    await read.execute({ path: 'c.ts' }, fixture.ctx);

    const result = await edit.execute(
      { path: 'c.ts', oldText: '  return input + 1;', newText: '  return input + 9;' },
      fixture.ctx,
    );

    expect(result.ok).toBe(true);
    expect(result.output).not.toMatch(/行尾/);
    expect(fixture.disk('c.ts')).toBe(LF.replace('input + 1', 'input + 9'));
  });

  /**
   * 归一之后撞上多处，仍然走多匹配那条拒绝——**不许因为"归一过"就顺手改第一处**。
   */
  it('归一之后出现多处时仍然要求显式 replaceAll', async () => {
    fixture.file('d.ts', ['a();', 'b();', 'a();', ''].join('\r\n'));
    await read.execute({ path: 'd.ts' }, fixture.ctx);

    const result = await edit.execute(
      { path: 'd.ts', oldText: 'a();\n', newText: 'c();\n' },
      fixture.ctx,
    );

    expect(result.code).toBe('multiple-matches');
    expect(fixture.disk('d.ts')).toBe(['a();', 'b();', 'a();', ''].join('\r\n'));
  });
});

/**
 * tasks 5.2 / design D5：`Edit` 的三条前置约束。
 *
 * 它们不是繁琐，是把模型的错误面积从整个文件缩小到一个片段：
 *  1. 未读过该文件即拒绝——凭记忆改写是盲写；
 *  2. 零匹配返回**最接近的候选片段**——只回一句「未匹配」等于让模型再猜一次；
 *  3. 多匹配要求显式全量替换标志——「改第一处」是一个没人声明过的默认。
 *
 * 每条拒绝用例都额外断言**磁盘内容一字未动**：拒绝的价值全在这里。
 */
import fs from 'node:fs';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createEditTool, createReadTool } from '@/tools';

import { makeFixture, type Fixture } from './support';

let fixture: Fixture;

const read = createReadTool();
const edit = createEditTool();

const SOURCE = [
  'function alpha(input) {',
  '  return input + 1;',
  '}',
  '',
  'function beta(input) {',
  '  return input + 2;',
  '}',
  '',
].join('\n');

beforeEach(() => {
  fixture = makeFixture('edit');
});

afterEach(() => {
  fixture.cleanup();
});

describe('约束一：未读先写被拒绝', () => {
  it('本次运行中未读过该文件时拒绝编辑，磁盘不变', async () => {
    fixture.file('a.ts', SOURCE);

    const result = await edit.execute(
      { path: 'a.ts', oldText: 'return input + 1;', newText: 'return input + 9;' },
      fixture.ctx,
    );

    expect(result.code).toBe('file-not-read');
    expect(fixture.disk('a.ts')).toBe(SOURCE);
  });

  it('读过之后同一路径即放行', async () => {
    fixture.file('a.ts', SOURCE);
    await read.execute({ path: 'a.ts' }, fixture.ctx);

    const result = await edit.execute(
      { path: 'a.ts', oldText: 'return input + 1;', newText: 'return input + 9;' },
      fixture.ctx,
    );

    expect(result.ok).toBe(true);
    expect(fixture.disk('a.ts')).toContain('return input + 9;');
  });

  it('登记的是解析后的真实路径：换一种写法指向同一文件同样算读过', async () => {
    fixture.file('nested/a.ts', SOURCE);
    await read.execute({ path: 'nested/a.ts' }, fixture.ctx);

    const result = await edit.execute(
      { path: './nested/../nested/a.ts', oldText: 'input + 2;', newText: 'input + 7;' },
      fixture.ctx,
    );

    expect(result.ok).toBe(true);
    expect(fixture.disk('nested/a.ts')).toContain('input + 7;');
  });

  it('编辑成功后该文件仍算已读，可连续编辑', async () => {
    fixture.file('a.ts', SOURCE);
    await read.execute({ path: 'a.ts' }, fixture.ctx);
    await edit.execute({ path: 'a.ts', oldText: 'alpha', newText: 'gamma' }, fixture.ctx);

    const second = await edit.execute(
      { path: 'a.ts', oldText: 'beta', newText: 'delta' },
      fixture.ctx,
    );

    expect(second.ok).toBe(true);
    expect(fixture.disk('a.ts')).toContain('function delta(input)');
  });
});

describe('约束二：零匹配返回最接近的候选片段', () => {
  it('待替换文本不存在时，返回文件里最像它的那一段及其行号', async () => {
    fixture.file('a.ts', SOURCE);
    await read.execute({ path: 'a.ts' }, fixture.ctx);

    const result = await edit.execute(
      { path: 'a.ts', oldText: 'function beta(inputs) {\n  return inputs + 2;\n}', newText: 'x' },
      fixture.ctx,
    );

    expect(result.code).toBe('no-match');
    // 候选必须是真实存在于文件里的片段，不是「未匹配」四个字。
    expect(result.output).toContain('function beta(input) {');
    expect(result.output).toContain('return input + 2;');
    // 行号让模型能直接定位：beta 从第 5 行开始。
    expect(result.output).toContain('5');
    expect(fixture.disk('a.ts')).toBe(SOURCE);
  });

  it('文件为空时如实说明没有候选，而不是编一个', async () => {
    fixture.file('empty.ts', '');
    await read.execute({ path: 'empty.ts' }, fixture.ctx);

    const result = await edit.execute(
      { path: 'empty.ts', oldText: 'anything', newText: 'x' },
      fixture.ctx,
    );

    expect(result.code).toBe('no-match');
    expect(result.output).toContain('没有找到');
  });
});

describe('约束三：多匹配要求显式全量替换标志', () => {
  it('出现多次且未声明全量替换时拒绝，并给出匹配次数', async () => {
    fixture.file('a.ts', SOURCE);
    await read.execute({ path: 'a.ts' }, fixture.ctx);

    const result = await edit.execute(
      { path: 'a.ts', oldText: 'function', newText: 'const' },
      fixture.ctx,
    );

    expect(result.code).toBe('multiple-matches');
    expect(result.output).toContain('2');
    expect(fixture.disk('a.ts')).toBe(SOURCE);
  });

  it('显式声明全量替换后全部替换', async () => {
    fixture.file('a.ts', SOURCE);
    await read.execute({ path: 'a.ts' }, fixture.ctx);

    const result = await edit.execute(
      { path: 'a.ts', oldText: 'input', newText: 'value', replaceAll: true },
      fixture.ctx,
    );

    expect(result.ok).toBe(true);
    expect(fixture.disk('a.ts')).not.toContain('input');
    expect(fixture.disk('a.ts')).toContain('function alpha(value)');
  });

  it('单处匹配不需要标志', async () => {
    fixture.file('a.ts', SOURCE);
    await read.execute({ path: 'a.ts' }, fixture.ctx);

    const result = await edit.execute(
      { path: 'a.ts', oldText: 'function alpha', newText: 'function omega' },
      fixture.ctx,
    );

    expect(result.ok).toBe(true);
    expect(fixture.disk('a.ts')).toContain('function omega(input)');
  });
});

describe('Edit 的入参校验', () => {
  it('oldText 与 newText 相同时拒绝——这不是一次编辑', async () => {
    fixture.file('a.ts', SOURCE);
    await read.execute({ path: 'a.ts' }, fixture.ctx);

    const result = await edit.execute(
      { path: 'a.ts', oldText: 'alpha', newText: 'alpha' },
      fixture.ctx,
    );

    expect(result.code).toBe('invalid-input');
    expect(fixture.disk('a.ts')).toBe(SOURCE);
  });

  it('读过之后文件被别人删掉，编辑如实报告读取失败', async () => {
    const target = fixture.file('a.ts', SOURCE);
    await read.execute({ path: 'a.ts' }, fixture.ctx);
    fs.rmSync(target);

    const result = await edit.execute(
      { path: 'a.ts', oldText: 'alpha', newText: 'x' },
      fixture.ctx,
    );

    expect(result.code).toBe('read-failed');
  });

  it('replaceAll 不是布尔值时拒绝——「truthy 即全量替换」是一次静默的越权', async () => {
    fixture.file('a.ts', SOURCE);
    await read.execute({ path: 'a.ts' }, fixture.ctx);

    const result = await edit.execute(
      { path: 'a.ts', oldText: 'function', newText: 'const', replaceAll: 'yes' },
      fixture.ctx,
    );

    expect(result.code).toBe('invalid-input');
    expect(fixture.disk('a.ts')).toBe(SOURCE);
  });

  it('oldText 为空串时拒绝——空串在任何文件里都「匹配」无数次', async () => {
    fixture.file('a.ts', SOURCE);
    await read.execute({ path: 'a.ts' }, fixture.ctx);

    const result = await edit.execute({ path: 'a.ts', oldText: '', newText: 'x' }, fixture.ctx);

    expect(result.code).toBe('invalid-input');
  });

  it('缺 newText 时拒绝，不把它当成「替换成空」', async () => {
    fixture.file('a.ts', SOURCE);
    await read.execute({ path: 'a.ts' }, fixture.ctx);

    const result = await edit.execute({ path: 'a.ts', oldText: 'alpha' }, fixture.ctx);

    expect(result.code).toBe('invalid-input');
    expect(fixture.disk('a.ts')).toBe(SOURCE);
  });

  it('写回失败时如实报告，不宣称已替换', async () => {
    fixture.file('a.ts', SOURCE);
    await read.execute({ path: 'a.ts' }, fixture.ctx);
    // 只读挂载、配额耗尽都是这个形态。用替身而不是 chmod：以 root 跑测试时
    // chmod 拦不住写入，那样的用例会在容器里静静地测不到东西。
    const context = {
      ...fixture.ctx,
      fs: {
        ...fixture.ctx.fs,
        writeFile: () => Promise.reject(new Error('EROFS: read-only file system')),
      },
    };

    const result = await edit.execute({ path: 'a.ts', oldText: 'alpha', newText: 'x' }, context);

    expect(result.code).toBe('write-failed');
    expect(fixture.disk('a.ts')).toBe(SOURCE);
  });
});

/**
 * **`Read` 与 `Edit` 必须读到同一个字符串。**
 *
 * 这条分叉在两条实现路径之间：`Read` 走 `readBytes` + `TextDecoder`（规范要求剥掉
 * 开头的 BOM），`Edit` 走 `WorkspaceFs.readFile`，而 Node 的 `'utf8'` **原样保留**
 * 那三个字节。同一个文件因此读出两个不同的字符串——而它们是同一批工具的两端：
 * 模型看到的是剥过的，`Edit` 拿去精确匹配的是没剥的。
 *
 * Windows 上这不是罕见形态：PowerShell 5.1 的 `Out-File -Encoding UTF8`、记事本的
 * 「UTF-8」写出来的都带 BOM，而模型自己写脚本落盘的文件就走这条路。
 *
 * 判据落在**盘上的字节**，不在"没报错"：一次首行替换必须真的落到第一行上。
 */
describe('Read 与 Edit 对同一个文件读到同一个字符串', () => {
  it('文件带 UTF-8 BOM 时，照着 Read 的结果改首行改得动', async () => {
    const body = ['{', '  "name": "旧名字"', '}', ''].join('\n');
    const path = fixture.file('conf.json', `\uFEFF${body}`);

    const shown = await read.execute({ path }, fixture.ctx);
    // 模型看到的第一个字符——它照着这个去写 oldText
    const firstLine = String(shown.output).split('\n')[0] ?? '';
    const edited = await edit.execute(
      { path, oldText: `${firstLine}\n  "name": "旧名字"`, newText: '{\n  "name": "新名字"' },
      fixture.ctx,
    );

    expect({ read: shown.ok, edit: edited.ok }).toEqual({ read: true, edit: true });
    expect(fs.readFileSync(path, 'utf8')).toContain('新名字');
  });

  it('BOM 不会被当成正文的一部分参与匹配', async () => {
    const path = fixture.file('b.txt', '\uFEFFalpha\n');

    await read.execute({ path }, fixture.ctx);
    // `oldText` 锚在文件的第一个字符上——模型抄的是 `Read` 给它看的内容，那一份没有
    // BOM。匹配得上，才说明两条路读到的是同一个字符串。
    const edited = await edit.execute({ path, oldText: 'alpha', newText: 'beta' }, fixture.ctx);

    expect(edited.ok).toBe(true);
    expect(fs.readFileSync(path, 'utf8')).toContain('beta');
  });

  /**
   * **编辑一行不许改掉这个文件的编码标记。**
   *
   * 这一条挡的是本次改动自己会引出的回归：`Edit` 是整份读、整份写回，正文一旦从
   * 剥过 BOM 的字符串派生，写回去的就不再带它——一次改一行的编辑顺手把 BOM 删了。
   *
   * 在 Windows 上这不是审美问题：**Windows PowerShell 5.1 在没有 BOM 时按 ANSI
   * （中文系统 = GBK）解析 `.ps1` 源文件**，脚本里的中文当场全部乱码；而本仓的
   * PowerShell 前奏（`$PSDefaultParameterValues['*:Encoding']='utf8'`）让 5.1 写出来
   * 的文件正好带 BOM。两条改动不放在一起看的话，第二条会把第一条修好的东西又打断
   * 一次，只是从"写"挪到了"执行"。`.csv` 同理——Excel 靠 BOM 才认 UTF-8。
   *
   * 判据落在**盘上的第一个字节**，不是"内容对了"：后者在 BOM 被删掉时照样绿。
   */
  it('原来带 BOM 的文件，编辑之后 BOM 还在原位', async () => {
    const path = fixture.file('script.ps1', '\uFEFFWrite-Host "旧"\n');

    await read.execute({ path }, fixture.ctx);
    const edited = await edit.execute(
      { path, oldText: 'Write-Host "旧"', newText: 'Write-Host "新"' },
      fixture.ctx,
    );

    expect(edited.ok).toBe(true);
    expect(fs.readFileSync(path, 'utf8')).toBe('\uFEFFWrite-Host "新"\n');
  });

  it('原来没有 BOM 的文件，编辑之后也不会凭空多出一个', async () => {
    const path = fixture.file('plain.ts', 'const a = 1;\n');

    await read.execute({ path }, fixture.ctx);
    const edited = await edit.execute(
      { path, oldText: 'const a = 1;', newText: 'const a = 2;' },
      fixture.ctx,
    );

    expect(edited.ok).toBe(true);
    expect(fs.readFileSync(path, 'utf8')).toBe('const a = 2;\n');
  });
});

/**
 * **`newText` 里的 `$` 是字面量，不是替换模式。**
 *
 * `String.prototype.replace` 即便 pattern 是**字符串**，replacement 里的 `$` 仍按
 * 替换模式解释：`$&` 是匹配本身、`$'` 是匹配之后的全部内容、`$1` 是捕获组。实测
 * `'abc'.replace('b', "x$'y")` 得到 `'axcyc'`——凭空多出一个 `c`。
 *
 * 而 `replaceAll` 那条路走的是 `split/join`，**没有**这个行为。于是同一次编辑，
 * 加不加 `replaceAll` 结果不同，这本身就说明有一条是错的。
 *
 * 触发它不需要任何刁钻输入：`$'\n'` 是 bash 的 ANSI-C 引用，`$1` / `$&` 在 sed 与
 * 正则代码里到处都是，`$&` 还是 CSS 预处理器的常客。后果是**静默写坏文件**——工具
 * 报成功、盘上的内容与模型给的不是一回事，与 BOM 那件事同一类失效形态。
 *
 * 判据落在盘上的字节，且两条路（单次 / 全量）必须给出同一个答案。
 */
describe('newText 里的 $ 按字面量处理', () => {
  const DOLLARS = "prefix $' and $& and $1 suffix";

  it("单次替换：$' 不会把匹配之后的内容再插一遍", async () => {
    const path = fixture.file('a.sh', 'alpha\nomega\n');

    await read.execute({ path }, fixture.ctx);
    const edited = await edit.execute({ path, oldText: 'alpha', newText: DOLLARS }, fixture.ctx);

    expect(edited.ok).toBe(true);
    expect(fs.readFileSync(path, 'utf8')).toBe(`${DOLLARS}\nomega\n`);
  });

  it('全量替换与单次替换对同一段 newText 给出同一个答案', async () => {
    const once = fixture.file('once.sh', 'alpha\n');
    const all = fixture.file('all.sh', 'alpha\n');

    await read.execute({ path: once }, fixture.ctx);
    await read.execute({ path: all }, fixture.ctx);
    await edit.execute({ path: once, oldText: 'alpha', newText: DOLLARS }, fixture.ctx);
    await edit.execute(
      { path: all, oldText: 'alpha', newText: DOLLARS, replaceAll: true },
      fixture.ctx,
    );

    expect(fs.readFileSync(once, 'utf8')).toBe(fs.readFileSync(all, 'utf8'));
  });
});

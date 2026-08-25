/**
 * 四件工具的**失败路径**。走通那条路在 `tools.test.ts`。
 *
 * ## 为什么这一半单独成一份
 *
 * 不是为了凑行数。这一半守的是同一条纪律的四个面，而那条纪律是本包最容易被悄悄
 * 破坏的东西（`src/tools.ts` 文件头的「`ToolResult` 三条纪律」之一）：
 *
 *  1. **工具不抛错，工具返回结果**。抛出去的异常会被循环裹成一句泛化的「工具失败」，
 *     把模型唯一能据以纠错的信息扔掉。于是每一条都断 `code`——那是个闭集，
 *     模型据它换路；只断 `ok === false` 等于什么都没断。
 *  2. **`WikiError` 的码不许被 fallback 顶掉**。`WIKI_ERROR_TO_TOOL` 存在的全部理由
 *     就是这个：一个"工作区根算不出落点"的配置失误报成 `read-failed`，
 *     用户会去查文件权限。
 *  3. **拒绝的时候盘上一个字节都不许动**。每一条都跟一句盘上的断言。
 *  4. **落点是软链时边界仍然成立**。`layout.ts` 只做字符串拼接（它明写不 realpath、
 *     不折叠 `..`），所以落点本身给不出任何边界保证——兑现它的是 `guardWritePath`。
 *     `wiki/` 或 `wiki/raw/` 被指到工作区之外时，这两件工具必须什么都不写。
 */
import { afterEach, describe, expect, it } from 'vitest';

import type { ToolResult } from '@topos/core';

import { TODAY, cleanupFixtures, entriesAt, initialized, makeFixture } from './support/tools';

afterEach(cleanupFixtures);

/** 撞名最多往后编到这个序号（`src/tools.ts` 的 `MAX_NAME_ATTEMPTS`）。 */
const MAX_NAME_ATTEMPTS = 99;

describe('只读运行', () => {
  it('wiki_init 拒绝，且工作区里连 wiki/ 都不建', async () => {
    const wiki = makeFixture('init-read-only', { mode: 'read-only' });

    const result = await wiki.tool('wiki_init').execute({}, wiki.ctx);

    // 模式闸排在所有路径判定之前：模型据这个码才知道换路径没用。
    expect(result.code).toBe('read-only-mode');
    expect(wiki.list('')).toEqual([]);
  });

  it('wiki_ingest 拒绝，raw/ 一个字节都不落', async () => {
    // 知识库是在可写的那次运行里建起来的，这一次只读——只读拒的是这一次的写。
    const wiki = await initialized('ingest-read-only');

    const result = await wiki
      .tool('wiki_ingest')
      .execute({ content: '正文', title: '一份源' }, wiki.ctxWith('read-only'));

    expect(result.code).toBe('read-only-mode');
    expect(wiki.list('wiki/raw')).toEqual([]);
  });
});

describe('工作区根算不出落点', () => {
  /*
   * 相对根会被 Node 按**进程当前目录**解析（`layout.ts` 文件头写了这条），于是
   * `wikiLayout` 当场抛 `WikiError('invalid-input')`。四件工具都得把它接住：
   * 抛出去等于让模型只看到一句泛化的「工具失败」，而这是一个配置失误，
   * 它换多少种参数都不会好。
   *
   * 码必须是 `invalid-input`，不是各自的 fallback（三件的 fallback 是 `read-failed`）
   * ——那正是 `WIKI_ERROR_TO_TOOL` 存在的理由。
   */
  it('四件工具一律返回失败结果而不是抛异常，且 WikiError 的码原样翻过来', async () => {
    const wiki = makeFixture('relative-root', { workspaceRoot: 'relative-ws' });
    const run = async (name: string, input: unknown): Promise<ToolResult> =>
      wiki.tool(name).execute(input, wiki.ctx);

    const results = [
      await run('wiki_init', {}),
      await run('wiki_ingest', { content: '正文', title: '一份源' }),
      await run('wiki_organize', {}),
      await run('wiki_status', {}),
    ];

    expect(results.map((one) => one.ok)).toEqual([false, false, false, false]);
    expect(results.map((one) => one.code)).toEqual([
      'invalid-input',
      'invalid-input',
      'invalid-input',
      'invalid-input',
    ]);
  });

  it('wiki_status 的这一次是拒绝，不是那句"还没建立"', async () => {
    const missing = makeFixture('status-missing');
    const broken = makeFixture('status-broken-root', { workspaceRoot: 'relative-ws' });

    const notBuilt = await missing.tool('wiki_status').execute({}, missing.ctx);
    const unresolvable = await broken.tool('wiki_status').execute({}, broken.ctx);

    // "还没建立"是现状的一种（成功）；"根算不出来"是配置失误（失败）。
    // 混成一句话的后果是用户跑去 `wiki_init`，而那一件同样会失败。
    expect(notBuilt.ok).toBe(true);
    expect(unresolvable.ok).toBe(false);
    expect(unresolvable.output).not.toBe(notBuilt.output);
  });
});

describe('落点被软链指到工作区之外', () => {
  it('wiki_init 拒绝，工作区外那个目录一个文件都没多', async () => {
    const wiki = makeFixture('init-escaping-link');
    const elsewhere = wiki.outside('elsewhere');
    wiki.link('wiki', elsewhere);

    const result = await wiki.tool('wiki_init').execute({}, wiki.ctx);

    expect(result.code).toBe('path-outside-workspace');
    expect(entriesAt(elsewhere)).toEqual([]);
  });

  it('wiki_ingest 拒绝，源的字节没有出去', async () => {
    const wiki = await initialized('ingest-escaping-link');
    const elsewhere = wiki.outside('elsewhere');
    // `raw/` 由第一次 `wiki_ingest` 建出来，此刻还不存在——正好把软链摆在这个位置。
    wiki.link('wiki/raw', elsewhere);

    const result = await wiki
      .tool('wiki_ingest')
      .execute({ content: '不许出去的正文', title: '一份源' }, wiki.ctx);

    expect(result.code).toBe('path-outside-workspace');
    expect(entriesAt(elsewhere)).toEqual([]);
  });
});

describe('写不进去时', () => {
  it('wiki_init 返回 write-failed，不把底层异常抛出去', async () => {
    const wiki = makeFixture('init-write-failed');
    // `wiki` 这个名字上是一个普通文件：建目录必然失败，而这不是模型的错。
    wiki.file('wiki', '这不是目录。\n');

    const result = await wiki.tool('wiki_init').execute({}, wiki.ctx);

    expect(result.code).toBe('write-failed');
    expect(wiki.disk('wiki')).toBe('这不是目录。\n');
  });

  it('wiki_ingest 返回 write-failed，不把底层异常抛出去', async () => {
    const wiki = await initialized('ingest-write-failed');
    wiki.file('wiki/raw', '这不是目录。\n');

    const result = await wiki
      .tool('wiki_ingest')
      .execute({ content: '正文', title: '一份源' }, wiki.ctx);

    expect(result.code).toBe('write-failed');
    expect(wiki.disk('wiki/raw')).toBe('这不是目录。\n');
  });

  /*
   * 撞名的处置是往后编号，但编号是有尽头的。**到头了就如实拒绝**：
   * 回头去覆盖第一份，就是一次无声的删除，而 `raw/` 是真相来源那一层。
   */
  it('同名的源编号用尽时拒绝，已有的那些一份都没被改', async () => {
    const wiki = await initialized('ingest-attempts-exhausted');
    const base = `${TODAY}-同一个标题`;
    for (let attempt = 1; attempt <= MAX_NAME_ATTEMPTS; attempt += 1) {
      wiki.file(`wiki/raw/${base}${attempt === 1 ? '' : `-${attempt}`}.md`, `第 ${attempt} 份。`);
    }

    const result = await wiki
      .tool('wiki_ingest')
      .execute({ content: '第一百份。', title: '同一个标题' }, wiki.ctx);

    expect(result.code).toBe('write-failed');
    expect(wiki.list('wiki/raw')).toHaveLength(MAX_NAME_ATTEMPTS);
    expect(wiki.disk(`wiki/raw/${base}.md`)).toBe('第 1 份。');
    expect(wiki.disk(`wiki/raw/${base}-${MAX_NAME_ATTEMPTS}.md`)).toBe(
      `第 ${MAX_NAME_ATTEMPTS} 份。`,
    );
  });
});

describe('wiki_ingest 的入参', () => {
  it('知识库还没建立时拒绝，且盘上一个字节都不落', async () => {
    const wiki = makeFixture('ingest-uninitialized');

    const result = await wiki
      .tool('wiki_ingest')
      .execute({ content: '正文', title: '一份源' }, wiki.ctx);

    expect(result.code).toBe('invalid-input');
    expect(wiki.exists('wiki')).toBe(false);
  });

  it('content 与 path 同时给或都不给都拒绝', async () => {
    const wiki = await initialized('ingest-input');
    const ingest = wiki.tool('wiki_ingest');

    const both = await ingest.execute(
      { content: '正文', path: 'inbox/a.md', title: '两个都给' },
      wiki.ctx,
    );
    const neither = await ingest.execute({ title: '都不给' }, wiki.ctx);

    expect(both.code).toBe('invalid-input');
    expect(neither.code).toBe('invalid-input');
    expect(wiki.list('wiki/raw')).toEqual([]);
  });

  /*
   * title 是**必填**，而"必填"不等于"键在就行"：一份叫空白的源在 `raw/` 里认不出来，
   * 在时间线上也说不出是什么。两种形态一起钉。
   */
  it('title 缺席或只有空白都拒绝，raw/ 不落', async () => {
    const wiki = await initialized('ingest-blank-title');
    const ingest = wiki.tool('wiki_ingest');

    const missing = await ingest.execute({ content: '正文' }, wiki.ctx);
    const blank = await ingest.execute({ content: '正文', title: '  \t ' }, wiki.ctx);

    expect(missing.code).toBe('invalid-input');
    expect(blank.code).toBe('invalid-input');
    expect(wiki.list('wiki/raw')).toEqual([]);
  });

  it('content 只有空白时拒绝：那不是一份源', async () => {
    const wiki = await initialized('ingest-blank-content');

    const result = await wiki
      .tool('wiki_ingest')
      .execute({ content: '  \n\t\n ', title: '空源' }, wiki.ctx);

    expect(result.code).toBe('invalid-input');
    expect(wiki.list('wiki/raw')).toEqual([]);
  });

  it('PDF 不解析：拒绝，且 raw/ 里不留任何东西', async () => {
    const wiki = await initialized('ingest-pdf');
    wiki.file('inbox/一份报告.pdf', '%PDF-1.7\n');

    const result = await wiki
      .tool('wiki_ingest')
      .execute({ path: 'inbox/一份报告.pdf', title: '一份报告' }, wiki.ctx);

    expect(result.code).toBe('invalid-input');
    expect(wiki.list('wiki/raw')).toEqual([]);
  });

  /*
   * 读那一侧的边界由 `guardConfinedReadPath` 兑现。工作区之外的文件**吸不进来**：
   * 吸进来的那一份会跟着 `wiki/` 一起进 git，而用户从没打算把它交出去。
   */
  it('path 逐级上爬到工作区之外时拒绝，外面那份文件没有被复制进来', async () => {
    const wiki = await initialized('ingest-outside-path');
    // 这份确实存在、也确实读得出来——拦住它的是边界，不是"文件不在"。
    wiki.outsideFile('elsewhere/秘密.md', '不该进知识库的东西。\n');

    const result = await wiki
      .tool('wiki_ingest')
      .execute({ path: '../elsewhere/秘密.md', title: '外面的东西' }, wiki.ctx);

    expect(result.code).toBe('path-outside-workspace');
    expect(wiki.list('wiki/raw')).toEqual([]);
  });

  /*
   * 源文件不存在时**必须失败**，不能落一份空文件顶上去：`raw/` 是真相来源那一层，
   * 一份内容为空的源比没有这份源坏得多——它看起来像是收录过了。
   */
  it('path 指向一个不存在的文件时报读取失败，raw/ 里不留半份空文件', async () => {
    const wiki = await initialized('ingest-missing-path');

    const result = await wiki
      .tool('wiki_ingest')
      .execute({ path: 'inbox/从来没有过.md', title: '不存在的源' }, wiki.ctx);

    expect(result.code).toBe('read-failed');
    expect(wiki.list('wiki/raw')).toEqual([]);
  });
});

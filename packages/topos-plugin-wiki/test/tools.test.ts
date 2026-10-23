/**
 * 四件工具**走通那条路**的行为用例。失败路径在 `tools-failure-paths.test.ts`
 * ——两份分开是关注点的划分，也是单文件行数的要求。
 *
 * 三条纪律照 `control/rules/tdd-workflow.md` 与 `control/rules/coding-standards.md`：
 *
 *  1. **真的读写文件**。夹具是真临时目录 + core 真正的 `WorkspaceFs` 与路径解析器
 *     （见 `test/support/tools.ts`）。把文件系统 mock 掉之后，"幂等"与"只增不改"
 *     这两条恰恰都不再被测——它们是**盘上的事实**，不是某个替身被调过几次。
 *  2. **断结构不断文案**。要断的那几句话一律从 `@/tools` 引常量比对：措辞改了
 *     用例不该红，而"这句话到底有没有出现在返回里"必须红。清点那两行的翻面
 *     一个字都不引（见「现状摘要」那一节）：断的是"它变了没有"，不是它写了什么。
 *  3. **不睡墙钟**。本文件一处 `setTimeout` 都没有。
 */
import { afterEach, describe, expect, it } from 'vitest';

import type { ToolExtensionContext } from '@topos/core';

import { DEFAULT_SCHEMA } from '@/layout';
import {
  WIKI_IMAGE_NOT_UNDERSTOOD_NOTE,
  WIKI_IMAGE_UNDERSTOOD_NOTE,
  WIKI_ORGANIZE_NOT_AUTOMATIC,
  WIKI_TOOL_NAMES,
  wikiToolExtension,
} from '@/tools';
import { WIKI_GEN_DIR, WIKI_INDEX_FILE, WIKI_LOG_ENTRY_PREFIX, WIKI_RAW_DIR } from '@/types';

import { PNG_BYTES, TODAY, cleanupFixtures, initialized, makeFixture } from './support/tools';

afterEach(cleanupFixtures);

/** 清点结果里那些待整理条目。**按行首取**，与模型读它的方式一致。 */
function items(output: string): readonly string[] {
  return output.split('\n').filter((line) => line.startsWith('- '));
}

/** 两份账本那一行。取「含 `gen/index.md` 的那一行」，不依赖它排在第几行。 */
function ledgerLine(output: string): string {
  const found = output
    .split('\n')
    .find((line) => line.includes(`${WIKI_GEN_DIR}/${WIKI_INDEX_FILE}`));
  if (found === undefined) {
    throw new Error(`清点结果里没有账本那一行：\n${output}`);
  }
  return found;
}

describe('wiki_init', () => {
  it('建出约定层与两份账本，SCHEMA.md 落的是缺省那一份', async () => {
    const wiki = makeFixture('init');

    const result = await wiki.tool('wiki_init').execute({}, wiki.ctx);

    expect(result.ok).toBe(true);
    expect(wiki.disk('wiki/SCHEMA.md')).toBe(DEFAULT_SCHEMA);
    // 两份账本建出来就是空的：`hasIndex` / `hasLog` 因此如实答"还没写过内容"。
    expect(wiki.disk('wiki/gen/index.md')).toBe('');
    expect(wiki.disk('wiki/gen/log.md')).toBe('');
  });

  it('幂等：已经存在的文件一个字节都不覆盖', async () => {
    const wiki = await initialized('init-idempotent');
    // 用户按自己的口味改过约定层，再来一次 `wiki_init`——这正是"幂等"要守的那件事。
    wiki.file('wiki/SCHEMA.md', '# 我自己的约定\n\n一个实体一页。\n');
    wiki.file('wiki/gen/index.md', '- [某个实体](某个实体.md)\n');

    const result = await wiki.tool('wiki_init').execute({}, wiki.ctx);

    expect(result.ok).toBe(true);
    expect(wiki.disk('wiki/SCHEMA.md')).toBe('# 我自己的约定\n\n一个实体一页。\n');
    expect(wiki.disk('wiki/gen/index.md')).toBe('- [某个实体](某个实体.md)\n');
  });
});

describe('wiki_ingest', () => {
  it('把一份文本源逐字原样落进 raw/', async () => {
    const wiki = await initialized('ingest-text');

    const result = await wiki
      .tool('wiki_ingest')
      .execute({ content: '第一段。\n第二段。\n', title: '第一份源' }, wiki.ctx);

    expect(result.ok).toBe(true);
    expect(wiki.disk(`wiki/raw/${TODAY}-第一份源.md`)).toBe('第一段。\n第二段。\n');
    expect(result.output).toContain(`raw/${TODAY}-第一份源.md`);
  });

  it('撞名不覆盖：原文件一字不动，新的一份落在带序号的名字上，返回里说得出用了哪个名字', async () => {
    const wiki = await initialized('ingest-collision');
    const ingest = wiki.tool('wiki_ingest');
    await ingest.execute({ content: '最早的那一份。', title: '同一个标题' }, wiki.ctx);

    const result = await ingest.execute(
      { content: '后来的那一份。', title: '同一个标题' },
      wiki.ctx,
    );

    expect(result.ok).toBe(true);
    // 只增不改：先到的那一份必须原封不动。
    expect(wiki.disk(`wiki/raw/${TODAY}-同一个标题.md`)).toBe('最早的那一份。');
    expect(wiki.disk(`wiki/raw/${TODAY}-同一个标题-2.md`)).toBe('后来的那一份。');
    // 返回里说清用的是哪个名字——否则模型下一步会去找一个不存在的文件。
    expect(result.output).toContain(`raw/${TODAY}-同一个标题-2.md`);
    expect(wiki.list('wiki/raw')).toHaveLength(2);
  });

  it('返回一条可直接追加进 log.md 的条目，行首前缀取自协议常量', async () => {
    const wiki = await initialized('ingest-log-line');

    const result = await wiki
      .tool('wiki_ingest')
      .execute({ content: '正文', title: '带日期的源' }, wiki.ctx);

    expect(result.output).toContain(`${WIKI_LOG_ENTRY_PREFIX}${TODAY}] ingest | 带日期的源`);
  });

  it('图像理解未启用：图片按字节存进 raw/，返回里说清内容尚未读取', async () => {
    const wiki = await initialized('ingest-image-off');
    wiki.bytes('inbox/photo.png', PNG_BYTES);

    const result = await wiki
      .tool('wiki_ingest')
      .execute({ path: 'inbox/photo.png', title: '一张图' }, wiki.ctx);

    expect(result.ok).toBe(true);
    // **明确降级**：字节确实进了知识库……
    expect(wiki.diskBytes(`wiki/raw/${TODAY}-一张图.png`)).toEqual(PNG_BYTES);
    // ……而"内容尚未读取"这件事必须说出口，不是静默跳过。
    expect(result.output).toContain(WIKI_IMAGE_NOT_UNDERSTOOD_NOTE);
  });

  it('图像理解已启用：不再说内容尚未读取', async () => {
    const wiki = await initialized('ingest-image-on');
    wiki.bytes('inbox/photo.png', PNG_BYTES);

    const result = await wiki
      .tool('wiki_ingest', true)
      .execute({ path: 'inbox/photo.png', title: '一张图' }, wiki.ctx);

    expect(result.ok).toBe(true);
    expect(result.output).not.toContain(WIKI_IMAGE_NOT_UNDERSTOOD_NOTE);
    expect(result.output).toContain(WIKI_IMAGE_UNDERSTOOD_NOTE);
  });

  /*
   * **认不出扩展名的一律按文本处理**（`IMAGE_EXTENSIONS` 是闭集，缺省结局最保守）。
   * 两件事一起守：补 `.md` 落盘（落一个没有扩展名的文件，人和 grep 都认不出它是源），
   * 以及不被误当图片（那会把模型引到"图像理解未启用"这条根本不存在的路上）。
   */
  it('源文件没有扩展名时按文本收录，落盘补上 .md，也不当成图片', async () => {
    const wiki = await initialized('ingest-no-extension');
    // 刻意摆在工作区顶层：路径里一个分隔符都没有，取名那一段也得对。
    wiki.file('NOTES', '随手记的几行。\n');

    const result = await wiki
      .tool('wiki_ingest')
      .execute({ path: 'NOTES', title: '随手记' }, wiki.ctx);

    expect(result.ok).toBe(true);
    expect(wiki.disk(`wiki/raw/${TODAY}-随手记.md`)).toBe('随手记的几行。\n');
    expect(result.output).not.toContain(WIKI_IMAGE_NOT_UNDERSTOOD_NOTE);
  });

  /*
   * 标题折文件名走的是**白名单**（只留字母数字与汉字）。全被折掉时得有一个确定的落点，
   * 而不是一个以连字符结尾的怪名字；更要紧的是，标题里的 `..` 与分隔符**出不了 `raw/`**。
   */
  it('标题里没有一个字能留下时落在确定的名字上，且出不了 raw/', async () => {
    const wiki = await initialized('ingest-unnamed');

    const result = await wiki
      .tool('wiki_ingest')
      .execute({ content: '正文', title: '../../' }, wiki.ctx);

    expect(result.ok).toBe(true);
    expect(wiki.disk(`wiki/raw/${TODAY}-未命名.md`)).toBe('正文');
    // 只落了这一个，没有顺手在 raw/ 上面或旁边建出任何东西。
    expect(wiki.list('wiki/raw')).toEqual([`${TODAY}-未命名.md`]);
    expect(wiki.list('wiki')).toEqual(['SCHEMA.md', 'gen', 'raw']);
  });

  /*
   * 不注入时钟时走的是 `wiki_ingest` 缺省的那只 `new Date()`。两件事：日期按**本地**
   * 日历日算（时间线是给人读的，UTC 会让西半球的傍晚落成明天），以及 `now()` 在一次
   * 调用里被取了两次（文件名一次、日志条目一次）——两次必须落在同一天。
   */
  it('不注入时钟时用真实的本地日历日，文件名与时间线条目取的是同一天', async () => {
    const wiki = makeFixture('ingest-default-clock');
    await wiki.liveTool('wiki_init').execute({}, wiki.ctx);
    const localDay = (at: Date): string =>
      [
        at.getFullYear(),
        `${at.getMonth() + 1}`.padStart(2, '0'),
        `${at.getDate()}`.padStart(2, '0'),
      ].join('-');

    const before = localDay(new Date());
    const result = await wiki
      .liveTool('wiki_ingest')
      .execute({ content: '正文', title: '缺省时钟' }, wiki.ctx);
    const after = localDay(new Date());

    const landed = /raw\/(\d{4}-\d{2}-\d{2})-/u.exec(result.output)?.[1];
    const logged = /^## \[(\d{4}-\d{2}-\d{2})\]/u.exec(
      result.output.split('\n').find((line) => line.startsWith(WIKI_LOG_ENTRY_PREFIX)) ?? '',
    )?.[1];
    // 跨零点时 `before` 与 `after` 是相邻的两天，落哪一天都对；落到别的日子就不对。
    expect([before, after]).toContain(landed);
    expect(logged).toBe(landed);
  });
});

describe('log.md 的形态', () => {
  it('两条 ingest 条目追加进 log.md 之后，按行首前缀取得出最近几条', async () => {
    const wiki = await initialized('log-grep');
    const ingest = wiki.tool('wiki_ingest');
    const first = await ingest.execute({ content: '甲', title: '甲源' }, wiki.ctx);
    const second = await ingest.execute({ content: '乙', title: '乙源' }, wiki.ctx);

    /*
     * **由模型把条目追加进去**——工具不写 `gen/`（design §4：整理与账本没有机器保证）。
     * 这里替模型做那一步，为的是证明工具给出的那一条**格式对**：
     * `grep "^## \[" log.md | tail -5` 取得回来。
     */
    const lines = [first.output, second.output]
      .map((output) => output.split('\n').find((line) => line.startsWith(WIKI_LOG_ENTRY_PREFIX)))
      .filter((line): line is string => line !== undefined);
    wiki.file('wiki/gen/log.md', `${lines.join('\n')}\n`);

    const entries = wiki
      .disk('wiki/gen/log.md')
      .split('\n')
      .filter((line) => line.startsWith(WIKI_LOG_ENTRY_PREFIX));
    expect(entries).toEqual([
      `${WIKI_LOG_ENTRY_PREFIX}${TODAY}] ingest | 甲源`,
      `${WIKI_LOG_ENTRY_PREFIX}${TODAY}] ingest | 乙源`,
    ]);
  });
});

describe('wiki_organize', () => {
  it('列出还没有整理进 gen/ 的源，一条不落', async () => {
    const wiki = await initialized('organize-pending');
    const ingest = wiki.tool('wiki_ingest');
    await ingest.execute({ content: '甲', title: '甲源' }, wiki.ctx);
    await ingest.execute({ content: '乙', title: '乙源' }, wiki.ctx);

    const result = await wiki.tool('wiki_organize').execute({}, wiki.ctx);

    expect(result.ok).toBe(true);
    expect(result.output).toContain(`raw/${TODAY}-甲源.md`);
    expect(result.output).toContain(`raw/${TODAY}-乙源.md`);
  });

  it('明说它自己不整理——工具拿不到模型', async () => {
    const wiki = await initialized('organize-honest');
    await wiki.tool('wiki_ingest').execute({ content: '甲', title: '甲源' }, wiki.ctx);

    const result = await wiki.tool('wiki_organize').execute({}, wiki.ctx);

    expect(result.output).toContain(WIKI_ORGANIZE_NOT_AUTOMATIC);
  });

  it('工具描述里不许暗示它会自己整理', async () => {
    const wiki = makeFixture('organize-description');

    const organize = wiki.tool('wiki_organize');

    // 结构判据：那句"我不整理"的原话必须出现在描述里，而不是只写在返回值里
    // ——模型是先读描述再决定调不调它的。
    expect(organize.description).toContain(WIKI_ORGANIZE_NOT_AUTOMATIC);
  });

  it('知识库还没建立时拒绝，并指向 wiki_init', async () => {
    const wiki = makeFixture('organize-uninitialized');

    const result = await wiki.tool('wiki_organize').execute({}, wiki.ctx);

    expect(result.ok).toBe(false);
    expect(result.code).toBe('invalid-input');
    expect(result.output).toContain('wiki_init');
  });

  /*
   * **建了但一份源都没有**与**还没建立**是两回事：前者是成功的一次清点（清单为空），
   * 后者是拒绝。合成一件事的现象是模型看到一份空清单就认为没有东西要整理，
   * 而其实它连知识库都还没建。
   */
  it('建了但没有源时是一次成功的清点，清单为空；收录一份之后它才出现', async () => {
    const wiki = await initialized('organize-empty');
    const organize = wiki.tool('wiki_organize');

    const empty = await organize.execute({}, wiki.ctx);
    await wiki.tool('wiki_ingest').execute({ content: '甲', title: '甲源' }, wiki.ctx);
    const one = await organize.execute({}, wiki.ctx);

    expect(empty.ok).toBe(true);
    expect(items(empty.output)).toEqual([]);
    expect(items(one.output)).toEqual([`- ${WIKI_RAW_DIR}/${TODAY}-甲源.md`]);
  });

  /*
   * 「它哪天进来的」取自 `log.md` 里那一条，**不拿当下的时间顶**（`ingestedAtOf` 三条
   * 从严里的最后一条）。故意把时间线上那条写成另一个日期：清单里跟着变的才是读了它，
   * 照抄当天日期的实现在这条用例下当场红。
   */
  it('待整理清单里的收录时刻取自 log.md，取不到时不编一个', async () => {
    const wiki = await initialized('organize-ingested-at');
    const ingest = wiki.tool('wiki_ingest');
    await ingest.execute({ content: '甲', title: '甲源' }, wiki.ctx);
    await ingest.execute({ content: '乙', title: '乙源' }, wiki.ctx);
    // 时间线上只记了甲源，而且记的是另一天。log.md 不算引用语料，两份源都仍待整理。
    wiki.file(
      'wiki/gen/log.md',
      `${WIKI_LOG_ENTRY_PREFIX}2026-08-01] ingest | 甲源\n- 源：${WIKI_RAW_DIR}/${TODAY}-甲源.md\n`,
    );

    const result = await wiki.tool('wiki_organize').execute({}, wiki.ctx);

    // 按内容找，不按顺序找：清单的次序取自 `listFiles` 的排序，那不是本条要守的东西。
    const listed = items(result.output);
    const inLog = listed.find((one) => one.includes(`${TODAY}-甲源.md`));
    const notInLog = listed.find((one) => one.includes(`${TODAY}-乙源.md`));
    expect(listed).toHaveLength(2);
    expect(inLog).toContain('2026-08-01');
    // 时间线上没有它，就不给它编一个时刻——条目只剩路径本身。
    expect(notInLog).toBe(`- ${WIKI_RAW_DIR}/${TODAY}-乙源.md`);
  });
});

describe('wiki_status', () => {
  it('报出源与页面各是哪些，收录一份新的就跟着变', async () => {
    const wiki = await initialized('status');
    const ingest = wiki.tool('wiki_ingest');
    await ingest.execute({ content: '甲', title: '甲源' }, wiki.ctx);
    wiki.file('wiki/gen/某个实体.md', '# 某个实体\n');
    const status = wiki.tool('wiki_status');

    const before = await status.execute({}, wiki.ctx);
    await ingest.execute({ content: '乙', title: '乙源' }, wiki.ctx);
    const after = await status.execute({}, wiki.ctx);

    expect(before.ok).toBe(true);
    expect(before.output).toContain(`raw/${TODAY}-甲源.md`);
    expect(before.output).not.toContain(`raw/${TODAY}-乙源.md`);
    expect(after.output).toContain(`raw/${TODAY}-乙源.md`);
  });

  it('知识库还没建立时不是失败：那是一个合法状态，如实报出并指向 wiki_init', async () => {
    const wiki = makeFixture('status-uninitialized');

    const result = await wiki.tool('wiki_status').execute({}, wiki.ctx);

    expect(result.ok).toBe(true);
    expect(result.output).toContain('wiki_init');
  });

  it('建了但没有源，与还没建立，给出的是两份不同的答案', async () => {
    const built = await initialized('status-built-empty');
    const never = makeFixture('status-never-built');

    const empty = await built.tool('wiki_status').execute({}, built.ctx);
    const missing = await never.tool('wiki_status').execute({}, never.ctx);

    expect(empty.ok).toBe(true);
    expect(items(empty.output)).toEqual([]);
    // 两者的 `rawCount` 都是 0，而用户的下一步完全相反——说成同一句话，
    // 第一次用的人会以为自己存过的东西丢了。
    expect(missing.output).not.toBe(empty.output);
  });
});

describe('现状摘要', () => {
  /*
   * `hasIndex` / `hasLog` 的判据是「**有且非空**」。三段各钉一处，一处都不引原话：
   * 断的是那一行**变了没有**，措辞改了不该红。
   */
  it('两份账本各报各的：只有空白仍算没写过，各写进内容后各自翻面', async () => {
    const wiki = await initialized('status-ledgers');
    const status = wiki.tool('wiki_status');
    const lineNow = async (): Promise<string> =>
      ledgerLine((await status.execute({}, wiki.ctx)).output);

    const fresh = await lineNow();
    wiki.file('wiki/gen/index.md', ' \n\t\n');
    wiki.file('wiki/gen/log.md', '   ');
    const blank = await lineNow();
    wiki.file('wiki/gen/index.md', '- 某一页\n');
    const indexOnly = await lineNow();
    wiki.file('wiki/gen/log.md', `${WIKI_LOG_ENTRY_PREFIX}${TODAY}] organize | 某一页\n`);
    const both = await lineNow();

    expect(blank).toBe(fresh);
    expect(indexOnly).not.toBe(blank);
    expect(both).not.toBe(indexOnly);
  });
});

describe('工具贡献', () => {
  it('装出四件工具，名字与本包公示的那张表一致', () => {
    /*
     * 只给平台配置空壳：工具贡献会读取通用扩展槽访问面，但不读取运行或任何
     * 宿主专用字段；其余事实仍全部来自 `ToolContext`。
     */
    const tools = wikiToolExtension()({ config: {} } as unknown as ToolExtensionContext);

    expect(tools.map((one) => one.name)).toEqual([...WIKI_TOOL_NAMES]);
    expect(tools.map((one) => one.uiPresentation)).toEqual([
      { title: '建立知识库', tone: 'blue', icon: 'list-tree' },
      { title: '收录资料', tone: 'blue', icon: 'download' },
      { title: '整理知识库', tone: 'blue', icon: 'notebook-pen' },
      { title: '查看知识库', tone: 'blue', icon: 'file-search' },
    ]);
  });

  it('插件被目录运行时激活后始终兑现自己声明的工具', () => {
    const extension = wikiToolExtension();
    const context = { config: {} } as unknown as ToolExtensionContext;

    expect(extension(context).map((tool) => tool.name)).toEqual([...WIKI_TOOL_NAMES]);
  });

  it('四件工具的入参模式都是对象形态，且只有 wiki_ingest 有必填项', () => {
    const wiki = makeFixture('schemas');

    const schemas = WIKI_TOOL_NAMES.map((name) => wiki.tool(name).inputSchema);

    expect(schemas.map((schema) => schema.type)).toEqual(['object', 'object', 'object', 'object']);
    expect(schemas.map((schema) => schema.required ?? [])).toEqual([[], ['title'], [], []]);
  });
});

/**
 * **`wiki_status` 与 `wiki_organize` 的输出几乎相同，描述必须说得出差别。**
 *
 * 两句一样的话，模型只会随便挑一个调。判据落在结构上：两段描述不同，且只有
 * `wiki_organize` 那段写出「怎样才算整理过」——判据是页面正文里出现源的相对路径
 * （`survey.ts`），不写出来模型就会一遍遍重整理同一份源。
 */
describe('status 与 organize 的描述各说各的', () => {
  it('两段描述不同，且 organize 说出了「写出源路径才算整理过」的判据', () => {
    const wiki = makeFixture('descriptions-differ');

    const status = wiki.tool('wiki_status').description;
    const organize = wiki.tool('wiki_organize').description;

    expect(status).not.toBe(organize);
    expect(organize).toContain('待整理');
    expect(organize).toMatch(/raw\/[^\s）)]*\.md/);
    expect(status).not.toContain(WIKI_ORGANIZE_NOT_AUTOMATIC);
  });
});

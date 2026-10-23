/**
 * **一份东西大到一次说不完的时候，怎么交付出去。**
 *
 * ## 实测形态
 *
 * 用户在 Windows 上让一队人产出一份 48KB 的 PRD，`artifact_publish` 连续两次调用
 * 失败，原话是「因内容过长导致 JSON 入参不完整」。最后他绕开了工具，改用
 * `[IO.File]::WriteAllText` 分三段写进文件。
 *
 * 根因不在工具的实现里，在**契约**上：`contents` 收的是全文，于是这份东西有多大，
 * 模型就得在**一次响应里**吐出多大。48KB 中文远超单次输出上限，撞上去就是截断，
 * 截断的 JSON 解析不了，这次调用整个作废。而且**重试必然再次失败**——限制在模型
 * 那一侧，不在工具这一侧，同一份内容重发一百次还是同样的长度。
 *
 * 旧契约（收一个已经落盘的 `path`）本来能绕开这件事，但它因为另一个理由被换掉了：
 * 模型「经常写错文件或者漏写文件」（`artifact-write.ts` 的那段说明）。那个理由在
 * 「路径是唯一的路」时成立，作为**大内容的逃生舱**则不成立——所以这里给的不是把
 * 路径还回去，而是两件事：
 *
 *  - **`append: true`**：这一段追加到同名的那份后面，不覆盖。落点仍然由运行时决定，
 *    模型手里仍然只有名字。
 *  - **只给名字、不给内容**：意思是「这份东西写完了，交付它」。工具从盘上读回完整
 *    的那一份进资料库，因此库里存的是**拼全的**内容，不是最后那一段。
 *
 * ## 为什么追加的那几次不进资料库
 *
 * 每一段都进库的话，一份分三次写完的交付物会在资料库里并排躺着三条，前两条还都是
 * 半截的——而资料库是给人翻的（`artifact-publish.ts` 那段「用户找东西是去目录里找」）。
 * 一条半截的交付物比没有更糟：它看起来是完整的。
 */
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import type { ArtifactRecord } from '@/artifact';
import { DEFAULT_DRAFTS_DIRNAME, DEFAULT_OUTPUT_DIRNAME } from '@/artifact';
import { createArtifactLibrary, type ArtifactLibrary } from '@/library';
import { createLocalEventStore } from '@topos/core/testing';
import { createArtifactDraftTool, createArtifactPublishTool } from '@/tools';
import type { Tool, ToolContext } from '@topos/core';

import { makeFixture, type Fixture } from './support/tools';

const ORIGIN = { sessionId: 'sess-1', runId: 'run-1' };

interface Harness {
  readonly base: Fixture;
  readonly library: ArtifactLibrary;
  readonly ctx: ToolContext;
  readonly publish: Tool;
  readonly draft: Tool;
}

let harness: Harness | undefined;

afterEach(() => {
  harness?.base.cleanup();
  harness = undefined;
});

function makeHarness(name: string): Harness {
  const base = makeFixture(name);
  let seq = 0;
  const library = createArtifactLibrary({
    workspaceId: 'ws-1',
    index: createLocalEventStore<ArtifactRecord>({ root: path.join(base.base, 'library') }),
    blobs: base.ctx.blobs,
    now: () => 1_700_000_000_000,
    newId: () => {
      seq += 1;
      return `art-${String(seq).padStart(3, '0')}`;
    },
  });
  return {
    base,
    library,
    ctx: base.ctx,
    publish: createArtifactPublishTool({ library, origin: ORIGIN, dir: DEFAULT_OUTPUT_DIRNAME }),
    draft: createArtifactDraftTool({ dir: DEFAULT_DRAFTS_DIRNAME }),
  };
}

describe('分段写：append 把一段接在同名那份后面', () => {
  it('三段接成一份完整的，落盘的是拼全的内容', async () => {
    harness = makeHarness('append-three');

    await harness.publish.execute(
      { name: 'prd.md', contents: '第一段\n', append: true },
      harness.ctx,
    );
    await harness.publish.execute(
      { name: 'prd.md', contents: '第二段\n', append: true },
      harness.ctx,
    );
    await harness.publish.execute(
      { name: 'prd.md', contents: '第三段\n', append: true },
      harness.ctx,
    );

    expect(harness.base.disk(`${DEFAULT_OUTPUT_DIRNAME}/prd.md`)).toBe('第一段\n第二段\n第三段\n');
  });

  /**
   * **第一段不需要先建文件。** 要求模型先来一次"不带 append 的空写"再追加的话，
   * 那就是一条它必须记住的仪式——而这次改动要治的病正是"模型记不住约定"。
   */
  it('文件还不存在时，第一段 append 就是新建', async () => {
    harness = makeHarness('append-first');

    const result = await harness.publish.execute(
      { name: 'new.md', contents: '开头', append: true },
      harness.ctx,
    );

    expect(result.ok).toBe(true);
    expect(harness.base.disk(`${DEFAULT_OUTPUT_DIRNAME}/new.md`)).toBe('开头');
  });

  it('追加的那几次一条都不进资料库——半截的交付物比没有更糟', async () => {
    harness = makeHarness('append-not-in-library');

    await harness.publish.execute({ name: 'prd.md', contents: 'A', append: true }, harness.ctx);
    await harness.publish.execute({ name: 'prd.md', contents: 'B', append: true }, harness.ctx);

    expect(await harness.library.search({ includeHistory: true, includeCleaned: true })).toEqual(
      [],
    );
  });

  /**
   * 回话里必须说得出**怎么收尾**。说不出的话模型写完最后一段就停在那儿了——盘上有
   * 一份完整的文件，资料库里什么都没有，而用户是去资料库里找交付物的。
   */
  it('回话说得出下一步：写完之后只给名字再调一次就进库', async () => {
    harness = makeHarness('append-says-next');

    const result = await harness.publish.execute(
      { name: 'prd.md', contents: 'A', append: true },
      harness.ctx,
    );

    expect(result.output).toContain('prd.md');
    /*
     * **断的是那两个机制词，不是句子。**
     *
     * 此前这里是 `/不给|不带|省略|不再给/`——那是在守措辞，而 `control/rules/user-facing-copy.md`
     * 明令不许拿断言去钉文案。收尾这条路对模型只有两件事要交代：还用哪个键（`append`
     * 继续写），以及**不要**给哪个键（`contents`）。两个键名都是契约的一部分，改名了这条
     * 用例该红；而句子怎么写不该由它管。
     */
    expect(result.output).toContain('append');
    expect(result.output).toContain('contents');
  });

  it('累计字节数要报出来——模型据它判断还该不该继续切段', async () => {
    harness = makeHarness('append-reports-total');

    await harness.publish.execute({ name: 'a.txt', contents: '一二三', append: true }, harness.ctx);
    const second = await harness.publish.execute(
      { name: 'a.txt', contents: '四五', append: true },
      harness.ctx,
    );

    /*
     * 两个数都要在，而且**不能相等**——只断一个的话，"把累计报成段长"与"把段长报成累计"
     * 这两个变异各有一个躲得过去。取中文是为了让两个数天然不同（UTF-8 下 3 字 = 9 字节、
     * 2 字 = 6 字节，累计 15），一个含 5 的字符串再也蒙不到。
     */
    expect(second.output).toContain('6');
    expect(second.output).toContain('15');
  });
});

describe('收尾：只给名字，把已经写完的那份交付出去', () => {
  it('库里存的是拼全的内容，不是最后那一段', async () => {
    harness = makeHarness('finalize-full');
    await harness.publish.execute(
      { name: 'prd.md', contents: '前半\n', append: true },
      harness.ctx,
    );
    await harness.publish.execute(
      { name: 'prd.md', contents: '后半\n', append: true },
      harness.ctx,
    );

    const result = await harness.publish.execute(
      { name: 'prd.md', description: '产品需求文档' },
      harness.ctx,
    );

    expect(result.ok).toBe(true);
    const [entry] = await harness.library.search();
    expect(entry?.artifact.name).toBe('prd.md');
    expect(entry?.artifact.description).toBe('产品需求文档');
    expect(new TextDecoder().decode(await harness.library.fetch(entry?.artifact.id ?? ''))).toBe(
      '前半\n后半\n',
    );
  });

  it('收尾不动盘上那份——它已经是完整的了', async () => {
    harness = makeHarness('finalize-keeps-disk');
    await harness.publish.execute({ name: 'a.txt', contents: '内容', append: true }, harness.ctx);

    await harness.publish.execute({ name: 'a.txt' }, harness.ctx);

    expect(harness.base.disk(`${DEFAULT_OUTPUT_DIRNAME}/a.txt`)).toBe('内容');
  });

  /**
   * 名字对不上一份已经落盘的东西时，**说清楚是哪一种错**：模型的出路完全不同——
   * 一个是"你把名字写错了"，一个是"你还没写内容"。一句泛化的失败只会让它换个写法
   * 再试一遍。
   */
  it('这个名字底下什么都没有——是一次可读的失败，不是抛异常', async () => {
    harness = makeHarness('finalize-missing');

    const result = await harness.publish.execute({ name: 'never-written.md' }, harness.ctx);

    expect(result).toMatchObject({ ok: false, code: 'invalid-input' });
    expect(result.output).toContain('never-written.md');
    expect(await harness.library.search()).toEqual([]);
  });
});

/**
 * **"没给内容"与"这份写完了"必须分得开。**
 *
 * 独立评审指出的两个静默误用形态，同一个根：整套设计里原本没有"这是一次新的分段写入的
 * 开头"这个信号，于是工具只能问盘上有没有那个文件——而那个问题答不了它想问的事。
 *
 *  1. **漏填 `contents` 静默交付上一版**：`prd.md` 上一轮已完整发布过，这一轮模型想发
 *     新版却漏了 `contents` → 收尾路读回旧文件，带着新的描述与标签进库，`ok: true`。
 *     用户在资料库里拿到一条"新交付物"，内容是上一版，**没有任何一处会报错**。
 *  2. **`append` 接在上一版后面**：第 N 轮发布了 `report.md`，第 N+1 轮模型改用三段
 *     `append` 重写它 → 盘上是「旧全文 + 新全文」，收尾把这一坨交付出去。
 *
 * 修法是让工具自己记住**本次运行里哪些名字已经写过**。通常第一段 `append` 就是那个信号；
 * 若模型误把第一段直接发布，本轮的完整写入也要留下信号，让后续 `append` 能接回它。
 */
describe('分段写有明确的开头，不靠"盘上有没有这个文件"猜', () => {
  it('本轮误把第一段先发布后，后续 append 仍接得回第一段', async () => {
    harness = makeHarness('append-over-published');
    await harness.publish.execute({ name: 'report.md', contents: '第一版全文' }, harness.ctx);
    const first = (await harness.library.search())[0]?.artifact.id ?? '';

    await harness.publish.execute(
      { name: 'report.md', contents: '新版上半', append: true },
      harness.ctx,
    );
    await harness.publish.execute(
      { name: 'report.md', contents: '新版下半', append: true },
      harness.ctx,
    );

    expect(harness.base.disk(`${DEFAULT_OUTPUT_DIRNAME}/report.md`)).toBe(
      '第一版全文新版上半新版下半',
    );

    await harness.publish.execute({ name: 'report.md' }, harness.ctx);
    const [latest] = await harness.library.search();
    expect(latest?.artifact.supersedes).toBe(first);
    expect(
      await harness.library.search({ includeHistory: true, includeCleaned: true }),
    ).toHaveLength(2);
    expect(new TextDecoder().decode(await harness.library.fetch(latest?.artifact.id ?? ''))).toBe(
      '第一版全文新版上半新版下半',
    );
  });

  /**
   * **本次运行没有对这个名字分段写过，就没有"写完了"这回事。** 盘上那份是上一轮的，
   * 把它当成这次的产出交付出去，是在替模型断言一件它没做过的事。
   */
  it('名字底下躺着上一轮的文件，但本次没分段写过：收尾被拒', async () => {
    harness = makeHarness('finalize-stale');
    await harness.publish.execute({ name: 'prd.md', contents: '上一轮的内容' }, harness.ctx);
    const before = await harness.library.search();
    const nextRun = createArtifactPublishTool({
      library: harness.library,
      origin: { sessionId: 'sess-1', runId: 'run-2' },
      dir: DEFAULT_OUTPUT_DIRNAME,
    });

    const result = await nextRun.execute(
      { name: 'prd.md', description: '这一轮的新版' },
      harness.ctx,
    );

    expect(result).toMatchObject({ ok: false, code: 'invalid-input' });
    // 库里没有多出一条"内容是上一版"的新条目。
    expect(await harness.library.search()).toHaveLength(before.length);
  });

  /**
   * **另一个掉进收尾路的入口**：`contents` 被端点填成了数字 / 数组 / `null`。
   * `stringField` 对这些一律返回 `undefined`，于是一次"我给了内容"的调用会被读成
   * "这份写完了"——而"入参被端点填坏"正是这次改动要治的病本身。
   */
  it('contents 不是字符串：当场报错，不当成"写完了"', async () => {
    harness = makeHarness('contents-not-string');
    await harness.publish.execute({ name: 'a.txt', contents: '旧的' }, harness.ctx);

    const result = await harness.publish.execute({ name: 'a.txt', contents: 123 }, harness.ctx);

    expect(result).toMatchObject({ ok: false, code: 'invalid-input' });
    expect(result.output).toContain('contents');
  });

  it('同一次运行里分段写完再收尾：照常交付', async () => {
    harness = makeHarness('finalize-after-append');

    await harness.publish.execute({ name: 'ok.md', contents: '上半', append: true }, harness.ctx);
    await harness.publish.execute({ name: 'ok.md', contents: '下半', append: true }, harness.ctx);
    const result = await harness.publish.execute({ name: 'ok.md' }, harness.ctx);

    expect(result.ok).toBe(true);
    const [entry] = await harness.library.search();
    expect(new TextDecoder().decode(await harness.library.fetch(entry?.artifact.id ?? ''))).toBe(
      '上半下半',
    );
  });

  it('草稿那一路同样不接在上一轮后面', async () => {
    harness = makeHarness('draft-append-fresh');
    await harness.draft.execute({ name: 'log.txt', contents: '上一轮' }, harness.ctx);
    const nextRun = createArtifactDraftTool({ dir: DEFAULT_DRAFTS_DIRNAME });

    await nextRun.execute({ name: 'log.txt', contents: '这一轮', append: true }, harness.ctx);

    expect(harness.base.disk(`${DEFAULT_DRAFTS_DIRNAME}/log.txt`)).toBe('这一轮');
  });
});

describe('append 走的仍是同一道闸', () => {
  /**
   * **这一条是必须的，不是补齐对称。** 追加那条路要先按名字算出落点、再去读它——
   * 一个绕过边界判定自己拼路径的实现，在这条路上读到的、写到的都可能是工作区之外
   * 的文件，而只测覆盖写那条路的用例照样全绿（`artifact-landing.test.ts` 顶部记着
   * 同一条教训的另一半）。
   */
  it('追加也拒绝 ../ 逃逸', async () => {
    harness = makeHarness('append-escape');

    const result = await harness.publish.execute(
      { name: '../../leaked.txt', contents: '机密', append: true },
      harness.ctx,
    );

    expect(result.ok).toBe(false);
    expect(harness.base.exists('../../leaked.txt')).toBe(false);
  });

  it('收尾那条路同样拒绝 ../ 逃逸', async () => {
    harness = makeHarness('finalize-escape');

    const result = await harness.publish.execute({ name: '../../leaked.txt' }, harness.ctx);

    expect(result.ok).toBe(false);
    expect(await harness.library.search()).toEqual([]);
  });
});

describe('草稿也分得了段', () => {
  /**
   * 草稿这条路上大内容一样会撞上限——抓下来的原始数据、跑出来的日志都可能很长。
   * 两个工具的落点是同一份实现（`landArtifactFile`），追加自然也该是同一份；
   * 只给发布那一边的话，两条路会在下一次改动里漂开。
   */
  it('两段接成一份草稿', async () => {
    harness = makeHarness('draft-append');

    await harness.draft.execute({ name: 'log.txt', contents: '一行\n', append: true }, harness.ctx);
    await harness.draft.execute({ name: 'log.txt', contents: '二行\n', append: true }, harness.ctx);

    expect(harness.base.disk(`${DEFAULT_DRAFTS_DIRNAME}/log.txt`)).toBe('一行\n二行\n');
  });

  /**
   * 草稿**没有**收尾这个动作：它不进资料库，"写完了"对它不改变任何事情。
   * 因此缺内容仍然是一次失败——这条是既有契约（`artifact-landing.test.ts` 那条
   * 「两个工具都要求名字与内容都给全」断的就是它），这里钉住它没有被顺手放宽。
   */
  it('草稿仍然要求给内容——它没有"收尾"这回事', async () => {
    harness = makeHarness('draft-needs-contents');

    const result = await harness.draft.execute({ name: 'a.txt' }, harness.ctx);

    expect(result).toMatchObject({ ok: false, code: 'invalid-input' });
  });
});

describe('同一轮同名再次发布不再静默覆盖', () => {
  it('第二份不同内容缺少语义时拒绝，磁盘与资料库都保持第一份', async () => {
    harness = makeHarness('overwrite-intact');
    await harness.publish.execute({ name: 'a.txt', contents: '第一版' }, harness.ctx);

    const again = await harness.publish.execute({ name: 'a.txt', contents: '第二版' }, harness.ctx);

    expect(again).toMatchObject({ ok: false, code: 'invalid-input' });
    expect(again.output).toContain('append');
    expect(again.output).toContain('supersedes');
    expect(harness.base.disk(`${DEFAULT_OUTPUT_DIRNAME}/a.txt`)).toBe('第一版');
    expect(await harness.library.search()).toHaveLength(1);
  });

  /**
   * `append: false` 与不写这个键必须是同一件事。只认 `true` 这条判据与
   * `work` 那边的 `parallelChildren` 一致（`tools.ts` 的「只认 `true`」）。
   */
  it('append: false 就是覆盖，不是追加', async () => {
    harness = makeHarness('append-false');
    await harness.publish.execute({ name: 'a.txt', contents: '旧', append: true }, harness.ctx);

    await harness.publish.execute({ name: 'a.txt', contents: '新', append: false }, harness.ctx);

    expect(harness.base.disk(`${DEFAULT_OUTPUT_DIRNAME}/a.txt`)).toBe('新');
  });
});

/**
 * **入参被端点填坏的那几种，一次都不许咽下去。**
 *
 * 分段这整件事要治的病就是"端点把入参填坏"，在这里把填坏的值当成一个有意义的缺省，
 * 等于换个地方再犯一次同样的错。`contents` 那一格已经这么守了（非字符串当场拒），
 * 另外两格此前没有：
 *
 *  - **`append` 只认 `true`**，于是 `append: 'true'`（弱端点最常见的填法之一）被读成
 *    "不追加" → 整份覆盖 → **已经写下的那几段静默消失**，而这一段被当成完整的交付物
 *    发进资料库、`ok: true`。这是本仓最怕的那种失败：它看起来是完整的。
 *  - **`path` 非字符串**被 `stringField` 咽成 `undefined` → 落到"这份写完了"那条路 →
 *    报一句「本次运行没有用 append 往 … 里写过东西」，与实情毫无关系。
 *
 * `false` 与不写仍然是同一件事（上一节那条守着），收紧的只有**非布尔**。
 */
describe('填坏的入参当场拒，不静默换一种语义执行', () => {
  it('append 是字符串 true 时拒绝，且已经写下的那几段一个字节都没动', async () => {
    harness = makeHarness('append-not-boolean');
    await harness.publish.execute(
      { name: 'prd.md', contents: '第一段\n', append: true },
      harness.ctx,
    );

    const result = await harness.publish.execute(
      { name: 'prd.md', contents: '第二段\n', append: 'true' },
      harness.ctx,
    );

    expect(result).toMatchObject({ ok: false, code: 'invalid-input' });
    // 没被覆盖成"第二段"——那才是这条真正守的东西。
    expect(harness.base.disk(`${DEFAULT_OUTPUT_DIRNAME}/prd.md`)).toBe('第一段\n');
    expect(await harness.library.search({ includeHistory: true, includeCleaned: true })).toEqual(
      [],
    );
  });

  it('append 是数字时同样拒——判据是"不是布尔"，不是"不认识这个字符串"', async () => {
    harness = makeHarness('append-number');

    const result = await harness.publish.execute(
      { name: 'a.txt', contents: 'x', append: 1 },
      harness.ctx,
    );

    expect(result).toMatchObject({ ok: false, code: 'invalid-input' });
  });

  it('草稿那件工具同一条判据——两者共用同一段落盘实现', async () => {
    harness = makeHarness('draft-append-not-boolean');
    await harness.draft.execute({ name: 'note.md', contents: '甲\n', append: true }, harness.ctx);

    const result = await harness.draft.execute(
      { name: 'note.md', contents: '乙\n', append: 'yes' },
      harness.ctx,
    );

    expect(result).toMatchObject({ ok: false, code: 'invalid-input' });
    expect(harness.base.disk(`${DEFAULT_DRAFTS_DIRNAME}/note.md`)).toBe('甲\n');
  });

  it('path 填坏成数字时，说的是 path 填坏了，不是「你还没写过内容」', async () => {
    harness = makeHarness('path-not-string');

    const result = await harness.publish.execute({ name: 'a.txt', path: 123 }, harness.ctx);

    expect(result).toMatchObject({ ok: false, code: 'invalid-input' });
    expect(result.output).toContain('path');
  });

  /**
   * **`null` 是"没填"，不是"填坏"——这两件事必须分开。**
   *
   * 本仓自己写下的端点事实（`@topos/plugin-work` 的 `tool-input.ts`）：往一个字段传
   * `null`，有的端点原样给、有的变成 `"null"`、有的丢掉这一格。把原样给的那种判成
   * 硬错，就是造出一件**调用了必然失败、而模型删不掉那一格**的工具——正是这次改动
   * 要救的病本身。
   */
  it('append 是 null 就是"没给"，照旧覆盖写，不拒', async () => {
    harness = makeHarness('append-null');

    const result = await harness.publish.execute(
      { name: 'a.txt', contents: '正文', append: null },
      harness.ctx,
    );

    expect(result.ok).toBe(true);
    expect(harness.base.disk(`${DEFAULT_OUTPUT_DIRNAME}/a.txt`)).toBe('正文');
  });

  /**
   * **把 schema 里每一格都补成 `null` 的端点，收尾那一次必须走得通。**
   *
   * 按契约收尾只给 `name`，而这类端点实际发出去的是 `{ name, contents: null,
   * append: null, path: null }`。三格里任何一格把 `null` 判成"填坏"，这次调用就必然
   * 失败——而**内容在盘上、根本不在模型手里**，它换任何写法都过不去，分段这条路在
   * 那类端点上就此永久不通。三格必须同一条判据，这一条守的正是那个整体。
   */
  it('端点把三格都补成 null 时，收尾照样交付得出去', async () => {
    harness = makeHarness('all-null-finalize');
    await harness.publish.execute(
      { name: 'prd.md', contents: '前半\n', append: true },
      harness.ctx,
    );
    await harness.publish.execute(
      { name: 'prd.md', contents: '后半\n', append: true },
      harness.ctx,
    );

    const result = await harness.publish.execute(
      { name: 'prd.md', contents: null, append: null, path: null },
      harness.ctx,
    );

    expect(result.ok).toBe(true);
    const [entry] = await harness.library.search();
    expect(new TextDecoder().decode(await harness.library.fetch(entry?.artifact.id ?? ''))).toBe(
      '前半\n后半\n',
    );
  });

  it('path 是 null 且内容在 contents 里时照常落盘——这是完全合法的一次调用', async () => {
    harness = makeHarness('path-null');

    const result = await harness.publish.execute(
      { name: 'a.txt', contents: '正文', path: null },
      harness.ctx,
    );

    expect(result.ok).toBe(true);
    expect(harness.base.disk(`${DEFAULT_OUTPUT_DIRNAME}/a.txt`)).toBe('正文');
  });
});

/**
 * **落点先判，来源后读。**
 *
 * `path` 那条路此前先把源文件整个读进内存、再去解析落点，于是一次名字非法的调用要先
 * 付一次可能很大的读。而两件事的因果是反的：落点不合法时，来源是什么根本不重要。
 *
 * 判据落在**报出来的是哪一种错**：名字与来源同时不合法时，模型该被告知的是名字那条
 * ——它是这次调用里唯一改得动的东西。
 */
describe('path 那条路先判落点', () => {
  it('名字非法且源文件也不存在时，报的是名字那条', async () => {
    harness = makeHarness('path-name-first');

    const result = await harness.publish.execute(
      { name: '../escape.md', path: 'nowhere/missing.md' },
      harness.ctx,
    );

    expect(result).toMatchObject({ ok: false, code: 'invalid-input' });
    // 名字那条拒绝里必然有这个词；"读不到源文件"那条没有。
    expect(result.output).toContain('name');
  });
});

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
import { createLocalEventStore } from '@core/store/index';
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
    // 不断措辞，断的是"这句话里有没有把收尾动作说出来"——只给名字、不给内容。
    expect(result.output).toMatch(/不给|不带|省略|不再给/);
  });

  it('累计字节数要报出来——模型据它判断还该不该继续切段', async () => {
    harness = makeHarness('append-reports-total');

    await harness.publish.execute({ name: 'a.txt', contents: 'abc', append: true }, harness.ctx);
    const second = await harness.publish.execute(
      { name: 'a.txt', contents: 'de', append: true },
      harness.ctx,
    );

    expect(second.output).toContain('5');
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

describe('不带 append 的老写法一个字都没变', () => {
  it('覆盖写 + 进库，仍是一次调用的事', async () => {
    harness = makeHarness('overwrite-intact');
    await harness.publish.execute({ name: 'a.txt', contents: '第一版' }, harness.ctx);

    const again = await harness.publish.execute({ name: 'a.txt', contents: '第二版' }, harness.ctx);

    expect(again.ok).toBe(true);
    expect(harness.base.disk(`${DEFAULT_OUTPUT_DIRNAME}/a.txt`)).toBe('第二版');
    expect(await harness.library.search()).toHaveLength(2);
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

/**
 * **两个工具的落点契约：模型给名字与内容，落到哪儿由工具决定。**
 *
 * 这条改动的由来是实测：模型「经常写错文件或者漏写文件」。旧契约下
 * `artifact_publish` 收的是一个**已经存在的工作区路径**，于是交付要两步——先自己
 * `Write` 到某处，再指着它发布。第一步就是错的来源：写到工作区根、写到 `drafts/`、
 * 或者干脆忘了写。提示词里那句「最终交付物写进 `out/`」治不了它，因为那正是**要模型
 * 自己记住的路径约定**，而它记不住。
 *
 * 新契约把这件事整个从模型手里拿走：
 *
 *  - `artifact_draft`——内容落进草稿目录，**不进资料库**；
 *  - `artifact_publish`——内容落进交付目录，**同时**进资料库（界面据此展示）。
 *
 * 本文件钉的是「落点」这一半，且**两个方向都断**：落对了地方 + 没落到另一个地方。
 * 只断前者的话，一个把两个目录名写反的实现照样绿——两个工具会互相顶替。
 */
import fs from 'node:fs';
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

function makeHarness(name: string, dirs: { out?: string; drafts?: string } = {}): Harness {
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
    publish: createArtifactPublishTool({
      library,
      origin: ORIGIN,
      dir: dirs.out ?? DEFAULT_OUTPUT_DIRNAME,
    }),
    draft: createArtifactDraftTool({ dir: dirs.drafts ?? DEFAULT_DRAFTS_DIRNAME }),
  };
}

describe('artifact_publish：内容落进交付目录，同时进资料库', () => {
  it('只给名字与内容——文件落在交付目录下，资料库里同时有它', async () => {
    harness = makeHarness('publish-lands');

    const result = await harness.publish.execute(
      { name: 'report.md', contents: '# 结论\n三条。', description: '最终结论' },
      harness.ctx,
    );

    expect(result.ok).toBe(true);
    // 落点：交付目录，**不是**工作区根，也不是草稿目录。
    expect(harness.base.disk(`${DEFAULT_OUTPUT_DIRNAME}/report.md`)).toBe('# 结论\n三条。');
    expect(harness.base.exists('report.md')).toBe(false);
    expect(harness.base.exists(`${DEFAULT_DRAFTS_DIRNAME}/report.md`)).toBe(false);
    // 资料库：一条，名字与内容都对得上——「资产库要能展示」的那一半。
    const [entry] = await harness.library.search();
    expect(entry?.artifact.name).toBe('report.md');
    expect(entry?.artifact.description).toBe('最终结论');
    expect(new TextDecoder().decode(await harness.library.fetch(entry?.artifact.id ?? ''))).toBe(
      '# 结论\n三条。',
    );
  });

  it('回话里说得出它落在哪儿——模型要接着用它就得知道这个名字', async () => {
    harness = makeHarness('publish-says-where');

    const result = await harness.publish.execute({ name: 'a.txt', contents: 'x' }, harness.ctx);

    expect(result.output).toContain(`${DEFAULT_OUTPUT_DIRNAME}/a.txt`);
  });

  it('换一个交付目录名，落点跟着装配走——改的不是模型要学的东西', async () => {
    harness = makeHarness('publish-custom-dir', { out: 'deliver' });

    await harness.publish.execute({ name: 'a.txt', contents: 'x' }, harness.ctx);

    expect(harness.base.disk('deliver/a.txt')).toBe('x');
    expect(harness.base.exists(`${DEFAULT_OUTPUT_DIRNAME}/a.txt`)).toBe(false);
  });

  /*
   * **这里刻意没有一条「产物是快照」。**
   *
   * 写过一条（落盘之后改交付目录里那个文件、断言资料库纹丝不动），变异检验证明它
   * **杀不死任何东西**：无论工具用手里的内容快照、还是落盘之后再从盘上读回来，
   * 那一刻的字节都一样，两种实现对这条断言完全不可分。真正守着这条不变式的是
   * `artifact/snapshot.test.ts`（在盘上的文件被改被删之后仍取得回原样）与
   * `artifact-tools.test.ts` 的「取回后改它不影响原产物」。
   *
   * 一条永远不会红的用例比没有更糟：它让人以为这件事在这一层有网守着。
   */
});

describe('artifact_draft：内容落进草稿目录，一个字都不进资料库', () => {
  it('落在草稿目录下，资料库里一条都没有', async () => {
    harness = makeHarness('draft-lands');

    const result = await harness.draft.execute(
      { name: 'scratch.py', contents: 'print(1)' },
      harness.ctx,
    );

    expect(result.ok).toBe(true);
    expect(harness.base.disk(`${DEFAULT_DRAFTS_DIRNAME}/scratch.py`)).toBe('print(1)');
    expect(harness.base.exists(`${DEFAULT_OUTPUT_DIRNAME}/scratch.py`)).toBe(false);
    expect(await harness.library.search({ includeHistory: true, includeCleaned: true })).toEqual(
      [],
    );
  });

  it('回话里说得出草稿在哪儿——它下一步要拿别的工具去读它、去跑它', async () => {
    harness = makeHarness('draft-says-where');

    const result = await harness.draft.execute({ name: 'a.py', contents: 'x' }, harness.ctx);

    expect(result.output).toContain(`${DEFAULT_DRAFTS_DIRNAME}/a.py`);
  });

  it('同名同内容分别调两个工具，落在两个不同的文件上——它们不是同一条路', async () => {
    harness = makeHarness('two-landings');

    await harness.draft.execute({ name: 'a.txt', contents: '同一份内容' }, harness.ctx);
    await harness.publish.execute({ name: 'a.txt', contents: '同一份内容' }, harness.ctx);

    expect(harness.base.disk(`${DEFAULT_DRAFTS_DIRNAME}/a.txt`)).toBe('同一份内容');
    expect(harness.base.disk(`${DEFAULT_OUTPUT_DIRNAME}/a.txt`)).toBe('同一份内容');
    expect(await harness.library.search()).toHaveLength(1);
  });

  it('草稿可以反复覆写：那是模型自己的工作面，不必先读一遍', async () => {
    harness = makeHarness('draft-overwrite');
    await harness.draft.execute({ name: 'a.txt', contents: '第一版' }, harness.ctx);

    const again = await harness.draft.execute({ name: 'a.txt', contents: '第二版' }, harness.ctx);

    expect(again.ok).toBe(true);
    expect(harness.base.disk(`${DEFAULT_DRAFTS_DIRNAME}/a.txt`)).toBe('第二版');
  });
});

describe('名字是名字，不是一条可以逃出去的路径', () => {
  /**
   * **两个工具走的必须是同一道闸。** 分别断言两次而不是只断一次：落点这一半是共用
   * 实现，而共用实现最容易的退化方式恰恰是「其中一个绕过去自己拼路径」——那时只测
   * 一个工具的用例照样全绿。
   */
  it('两个工具都拒绝 ../ 逃逸，且工作区外一个文件都不多', async () => {
    harness = makeHarness('escape');
    const outside = path.join(harness.base.base, 'leaked.txt');

    const published = await harness.publish.execute(
      { name: '../../leaked.txt', contents: '机密' },
      harness.ctx,
    );
    const drafted = await harness.draft.execute(
      { name: '../../leaked.txt', contents: '机密' },
      harness.ctx,
    );

    expect(published.ok).toBe(false);
    expect(drafted.ok).toBe(false);
    expect(fs.existsSync(outside)).toBe(false);
    expect(await harness.library.search()).toEqual([]);
  });

  it('两个工具都拒绝绝对路径当名字', async () => {
    harness = makeHarness('absolute');
    const outside = path.join(harness.base.base, 'abs.txt');

    const published = await harness.publish.execute({ name: outside, contents: 'x' }, harness.ctx);
    const drafted = await harness.draft.execute({ name: outside, contents: 'x' }, harness.ctx);

    expect(published.ok).toBe(false);
    expect(drafted.ok).toBe(false);
    expect(fs.existsSync(outside)).toBe(false);
  });

  /**
   * **这一条是变异检验逼出来的。**
   *
   * 上面两条（`../` 与绝对路径）杀不死「把 `guardWorkspacePath` 整个拆掉、直接拼
   * 绝对路径」这个变异体——因为它们在更早一层就被 `assertArtifactName` 的**词法**
   * 校验挡下了，边界判定那一层根本没被问到。杀不死的正确反应是**把断言挪到有区分力
   * 的那一层**，而不是把它算作已经守住。
   *
   * 有区分力的形态只有一种：**词法上完全合法、文件系统语义上却出得去**——目录里一条
   * 指向工作区之外的软链。`assertArtifactName('link/leak.txt')` 一个字都挑不出毛病；
   * 只有 realpath 之后的比较拦得住它。
   */
  it('目录里那条指向工作区外的软链拦得住——词法合法不等于落点合法', async () => {
    harness = makeHarness('symlink-escape');
    const outsideDir = path.join(harness.base.base, 'outside-dir');
    fs.mkdirSync(outsideDir, { recursive: true });
    fs.mkdirSync(path.join(harness.base.root, DEFAULT_OUTPUT_DIRNAME), { recursive: true });
    fs.symlinkSync(outsideDir, path.join(harness.base.root, DEFAULT_OUTPUT_DIRNAME, 'link'));

    const result = await harness.publish.execute(
      { name: 'link/leak.txt', contents: '机密' },
      harness.ctx,
    );

    expect(result).toMatchObject({ ok: false, code: 'path-outside-workspace' });
    expect(fs.existsSync(path.join(outsideDir, 'leak.txt'))).toBe(false);
    expect(await harness.library.search()).toEqual([]);
  });

  it('名字里的层级留着——report/2024/q1.csv 不该被压平成一个文件名', async () => {
    harness = makeHarness('nested');

    await harness.publish.execute({ name: 'report/2024/q1.csv', contents: 'a,b\n' }, harness.ctx);

    expect(harness.base.disk(`${DEFAULT_OUTPUT_DIRNAME}/report/2024/q1.csv`)).toBe('a,b\n');
    expect((await harness.library.search())[0]?.artifact.name).toBe('report/2024/q1.csv');
  });

  it('两个工具都要求名字与内容都给全，缺一个是一次可读的失败而不是抛异常', async () => {
    harness = makeHarness('missing-fields');

    const noName = await harness.publish.execute({ contents: 'x' }, harness.ctx);
    const noContents = await harness.draft.execute({ name: 'a.txt' }, harness.ctx);

    expect(noName).toMatchObject({ ok: false, code: 'invalid-input' });
    expect(noContents).toMatchObject({ ok: false, code: 'invalid-input' });
    expect(harness.base.exists(`${DEFAULT_DRAFTS_DIRNAME}/a.txt`)).toBe(false);
  });
});

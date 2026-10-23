/**
 * **指着一个已经落盘的文件交付它。**
 *
 * ## 为什么这条路必须存在
 *
 * 模型手上常常**已经有一个文件**：`Bash` 跑脚本生成的图表、上一步 `Write` 写下的稿子、
 * 从 `uploads/` 里挑出来的那一份。此前入参表里只有 `contents`，于是这个场景没有路可走
 * ——模型只能把文件读进来、再原样当内容发出去，而那**又撞上单次输出上限**（用户原话：
 * 「它的 schema 中的 content 让模型以为只能写内容」）。一件本该零成本的事，被迫走了
 * 整份内容的一次往返，文件越大越必然失败。
 *
 * ## 与那条"去掉 path"的裁决不冲突
 *
 * `artifact-write.ts` 的文件头记着：旧契约收的是一个**已经存在的工作区路径**，交付因此
 * 是两步（先自己 `Write` 到某处、再指着它发布），而第一步就是错的来源——实测「经常写错
 * 文件或者漏写文件」。
 *
 * **那个裁决的语境是「`path` 是唯一的路」。** 那时模型每交付一次都得先自己选一个落点，
 * 而"落点"正是它记不住的东西。现在 `path` 是三条来源里的一条，且**落点仍然不在它手里**
 * ——`name` 决定叫什么，交付目录由运行时决定，`path` 只回答"内容从哪儿来"。
 * 同一条反对在这里不成立。
 *
 * ## 三条来源互斥
 *
 * `contents`（内容在这儿）、`path`（内容在那个文件里）、都不给（分段写完了，收尾）。
 * 同时给两条不是"更明确"，是**两个互相矛盾的指令**——静默挑一条执行是这一层最不该做的事。
 */
import fs from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import type { ArtifactRecord } from '@/artifact';
import { DEFAULT_OUTPUT_DIRNAME } from '@/artifact';
import { createArtifactLibrary, type ArtifactLibrary } from '@/library';
import { createLocalEventStore } from '@topos/core/testing';
import { createArtifactPublishTool } from '@/tools';
import type { Tool, ToolContext } from '@topos/core';

import { makeFixture, type Fixture } from './support/tools';

const ORIGIN = { sessionId: 'sess-1', runId: 'run-1' };

interface Harness {
  readonly base: Fixture;
  readonly library: ArtifactLibrary;
  readonly ctx: ToolContext;
  readonly publish: Tool;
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
  };
}

/** 在工作区里放一个已经存在的文件，模拟 `Bash` / `Write` 刚产出的东西。 */
function seedFile(base: Fixture, relative: string, contents: string): string {
  const absolute = path.join(base.root, relative);
  fs.mkdirSync(path.dirname(absolute), { recursive: true });
  fs.writeFileSync(absolute, contents, 'utf8');
  return absolute;
}

describe('从一个已有文件交付', () => {
  it('指着工作区里的文件发布：内容落进交付目录，同时进资料库', async () => {
    harness = makeHarness('from-path');
    seedFile(harness.base, 'scratch/chart.svg', '<svg>图</svg>');

    const result = await harness.publish.execute(
      { name: 'chart.svg', path: 'scratch/chart.svg', description: '趋势图' },
      harness.ctx,
    );

    expect(result.ok).toBe(true);
    expect(harness.base.disk(`${DEFAULT_OUTPUT_DIRNAME}/chart.svg`)).toBe('<svg>图</svg>');
    const [entry] = await harness.library.search();
    expect(entry?.artifact.name).toBe('chart.svg');
    expect(entry?.artifact.description).toBe('趋势图');
    expect(new TextDecoder().decode(await harness.library.fetch(entry?.artifact.id ?? ''))).toBe(
      '<svg>图</svg>',
    );
  });

  /**
   * **名字与来源是两件事。** `path` 只回答"内容从哪儿来"，叫什么仍然由 `name` 定——
   * 否则这条路就把落点又交回给模型了，而那正是当初去掉 `path` 要治的病。
   */
  it('可以换个名字交付：来源的文件名不决定产物叫什么', async () => {
    harness = makeHarness('from-path-rename');
    seedFile(harness.base, 'scratch/tmp-8f3a.csv', 'a,b\n1,2\n');

    await harness.publish.execute(
      { name: 'report/2024/q1.csv', path: 'scratch/tmp-8f3a.csv' },
      harness.ctx,
    );

    expect(harness.base.disk(`${DEFAULT_OUTPUT_DIRNAME}/report/2024/q1.csv`)).toBe('a,b\n1,2\n');
  });

  /**
   * 最常见的形态：`Bash` 直接把东西生成到了交付目录里。这时源与目标是同一个文件，
   * 写回去是幂等的——**不许因此把它清空或报错**。
   */
  it('源文件就在交付目录里：幂等，内容不丢', async () => {
    harness = makeHarness('from-path-same');
    seedFile(harness.base, `${DEFAULT_OUTPUT_DIRNAME}/out.txt`, '已经在那儿了');

    const result = await harness.publish.execute(
      { name: 'out.txt', path: `${DEFAULT_OUTPUT_DIRNAME}/out.txt` },
      harness.ctx,
    );

    expect(result.ok).toBe(true);
    expect(harness.base.disk(`${DEFAULT_OUTPUT_DIRNAME}/out.txt`)).toBe('已经在那儿了');
    expect(await harness.library.search()).toHaveLength(1);
  });

  it('回话里说得出它最终落在哪儿', async () => {
    harness = makeHarness('from-path-says-where');
    seedFile(harness.base, 'scratch/a.txt', 'x');

    const result = await harness.publish.execute(
      { name: 'a.txt', path: 'scratch/a.txt' },
      harness.ctx,
    );

    expect(result.output).toContain(`${DEFAULT_OUTPUT_DIRNAME}/a.txt`);
  });
});

describe('三条来源互斥，撞了就说出来', () => {
  /**
   * 同时给 `contents` 与 `path` 不是"更明确"，是**两个互相矛盾的指令**。静默挑一条
   * 执行是这一层最不该做的事：模型以为交付的是这个，实际交付的是那个，而没有任何
   * 一处会报错。
   */
  it('contents 与 path 同时给：拒绝，且一个字节都没落盘', async () => {
    harness = makeHarness('both-sources');
    seedFile(harness.base, 'scratch/a.txt', '文件里的');

    const result = await harness.publish.execute(
      { name: 'a.txt', contents: '入参里的', path: 'scratch/a.txt' },
      harness.ctx,
    );

    expect(result).toMatchObject({ ok: false, code: 'invalid-input' });
    expect(harness.base.exists(`${DEFAULT_OUTPUT_DIRNAME}/a.txt`)).toBe(false);
    expect(await harness.library.search()).toEqual([]);
  });

  /**
   * `append` 说的是"把这一段接在后面"，而 `path` 说的是"内容整个在那个文件里"。
   * 两者要么冲突、要么让人以为能"把一个文件追加进来"——后者是一个我们没有、也不打算
   * 提供的语义。说清楚比默默挑一个强。
   */
  /**
   * **正在分段写的名字，不许被 `path` 一把盖掉。**
   *
   * 独立评审指出的第四种组合：`path` 那条路在任何 ledger 判断之前就分流走了，而它是
   * 覆盖写。于是
   *
   * ```
   * {name:'r.md', contents:'第一段', append:true} ×3   → 盘上三段
   * {name:'r.md', path:'scratch/x.md'}                → 三段被静默覆盖
   * ```
   *
   * 三段内容无声消失，`ok: true`，没有任何一处说「你正在分段写这个名字」。这正是
   * `AppendLedger` 当初要杀的那种误用换了个门进来——上一次是拼接，这次是丢弃，
   * 同样不响。
   */
  it('这个名字正在分段写：path 被拒，已经写下的那几段一个字不动', async () => {
    harness = makeHarness('path-over-appending');
    seedFile(harness.base, 'scratch/other.md', '另一份东西');
    await harness.publish.execute({ name: 'r.md', contents: '第一段', append: true }, harness.ctx);
    await harness.publish.execute({ name: 'r.md', contents: '第二段', append: true }, harness.ctx);

    const result = await harness.publish.execute(
      { name: 'r.md', path: 'scratch/other.md' },
      harness.ctx,
    );

    expect(result).toMatchObject({ ok: false, code: 'invalid-input' });
    expect(harness.base.disk(`${DEFAULT_OUTPUT_DIRNAME}/r.md`)).toBe('第一段第二段');
  });

  it('append 与 path 同时给：拒绝', async () => {
    harness = makeHarness('append-and-path');
    seedFile(harness.base, 'scratch/a.txt', '文件里的');

    const result = await harness.publish.execute(
      { name: 'a.txt', path: 'scratch/a.txt', append: true },
      harness.ctx,
    );

    expect(result).toMatchObject({ ok: false, code: 'invalid-input' });
    expect(harness.base.exists(`${DEFAULT_OUTPUT_DIRNAME}/a.txt`)).toBe(false);
  });
});

describe('来源那条路也有边界', () => {
  it('源文件不存在：一次可读的失败，说得出是哪个路径', async () => {
    harness = makeHarness('source-missing');

    const result = await harness.publish.execute(
      { name: 'a.txt', path: 'scratch/nope.txt' },
      harness.ctx,
    );

    expect(result.ok).toBe(false);
    expect(result.output).toContain('nope.txt');
    expect(await harness.library.search()).toEqual([]);
  });

  /**
   * **读那一侧同样要过闸。** 只守写那一侧的话，`path` 就成了一条把工作区之外的文件
   * 读进资料库的路——而资料库是会被检索、会被取回、会被展示给用户的。
   *
   * **这条用例的路径层数是变异检验逼出来的。** 原先写的是 `../../secret.txt`，而夹具的
   * 工作区根是 `<base>/ws`——往上两级越过了那个文件，于是它被"文件不存在"挡下，
   * 拿掉边界判定照样绿。**一条永远不会红的用例比没有更糟**：它让人以为这里有网。
   * 现在指的是真实存在、且确实在工作区之外的那一个（`<base>/secret.txt`），
   * 拒绝的理由因此只能来自边界。
   */
  it('源路径指向工作区之外一个真实存在的文件：拒绝', async () => {
    harness = makeHarness('source-outside');
    const outside = path.join(harness.base.base, 'secret.txt');
    fs.writeFileSync(outside, '机密', 'utf8');
    // 先证明这条路径**确实指得到**那个文件——否则下面断的就又是"文件不存在"了。
    expect(fs.existsSync(path.join(harness.base.root, '../secret.txt'))).toBe(true);

    const result = await harness.publish.execute(
      { name: 'leaked.txt', path: '../secret.txt' },
      harness.ctx,
    );

    expect(result).toMatchObject({ ok: false, code: 'path-outside-workspace' });
    expect(harness.base.exists(`${DEFAULT_OUTPUT_DIRNAME}/leaked.txt`)).toBe(false);
    expect(await harness.library.search()).toEqual([]);
  });
});

describe('这条路对模型看得见', () => {
  /**
   * **这一条是这次改动的由来本身。** 用户实测的原话是「它的 schema 中的 content 让模型
   * 以为只能写内容，不能传路径」——入参表就是模型对这件工具的全部认知，一个没写进去的
   * 能力等于不存在。所以断的不只是"这一格在不在"，还有那句话有没有把**什么时候该用它**
   * 说出来。
   */
  it('入参表里有 path，且说清了它与 contents 的分工', async () => {
    harness = makeHarness('schema');
    const properties = harness.publish.inputSchema.properties;

    /*
     * **断的是契约，不是措辞。** 此前这里还有一句 `toContain('已经')`——那是在守文案，
     * 改一次说法就红，且它守不住任何行为（`control/rules/user-facing-copy.md` 明令不许拿断言
     * 去钉文案）。留下的两条都是契约的一部分：这一格收的是字符串，以及那句说明里点了
     * `contents` 的名（"与哪一格二选一"必须写在模型正在填的这一格里，本仓那条既有裁决）。
     */
    expect((properties.path as { type?: string }).type).toBe('string');
    expect(JSON.stringify(properties.path ?? {})).toContain('contents');
  });
});

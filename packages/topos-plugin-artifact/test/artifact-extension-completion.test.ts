/**
 * **交付一份没带扩展名的东西时，工具做什么。**
 *
 * 这一份用例守的是一次真实事故：一张 PNG 以「南京城市文化插画」为名交付，字节合法，
 * 界面上却只有一个图标——名字没有后缀，媒体类型退成 `application/octet-stream`，
 * 预览无从下手；而工具当时**已经知道那是 PNG**，仍然静默放行，错误直到用户点开才暴露。
 *
 * 两层防线，缺一层都不够：
 *
 *  - **落盘那一层**：格式是已知事实（来源文件的后缀、或内容的魔数）时补上扩展名。
 *    这不是猜意图——`artifact-write.ts` 那条「原样落盘」的裁决守的是**名字自己带了
 *    扩展名**的情形，它一个字没变。
 *  - **回执那一层**：仍然答不出格式时，把「这份东西没有扩展名」说出口。静默成功是
 *    那次事故的放大器：调用方以为一切正常，而唯一能纠正它的时刻就在这一句里。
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

/** 一张最小的合法 PNG 头：魔数 + IHDR 的开头，足够让内容自己说清它是什么。 */
const PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
]);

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

/** 往工作区里放一份二进制文件，模拟 `Bash` 刚生成出来的图。 */
function seedBytes(base: Fixture, relative: string, bytes: Uint8Array): void {
  const absolute = path.join(base.root, relative);
  fs.mkdirSync(path.dirname(absolute), { recursive: true });
  fs.writeFileSync(absolute, bytes);
}

function diskBytes(base: Fixture, relative: string): Uint8Array {
  return new Uint8Array(fs.readFileSync(path.join(base.root, relative)));
}

describe('名字没带扩展名，而格式是已知事实', () => {
  /** 事故的原形：来源文件带着 `.png`，交付时的名字是一句人话。 */
  it('来源文件带扩展名：落盘与资料库里的名字都补上它', async () => {
    harness = makeHarness('ext-from-source');
    seedBytes(harness.base, 'scratch/chart.png', PNG_BYTES);

    const result = await harness.publish.execute(
      { name: '南京城市文化插画', path: 'scratch/chart.png' },
      harness.ctx,
    );

    expect(result.ok).toBe(true);
    expect(diskBytes(harness.base, `${DEFAULT_OUTPUT_DIRNAME}/南京城市文化插画.png`)).toEqual(
      PNG_BYTES,
    );
    // 无后缀的那个名字**不该**同时躺在盘上：一次交付只落一份文件。
    expect(harness.base.exists(`${DEFAULT_OUTPUT_DIRNAME}/南京城市文化插画`)).toBe(false);
    const [entry] = await harness.library.search();
    expect(entry?.artifact.name).toBe('南京城市文化插画.png');
    expect(entry?.artifact.mediaType).toBe('image/png');
    expect(entry?.artifact.kind).toBe('image');
  });

  /** 回执里给的落点必须是**真实落点**——模型可能拿它去读、去引用。 */
  it('回执给出的是补全之后的落点', async () => {
    harness = makeHarness('ext-says-where');
    seedBytes(harness.base, 'scratch/chart.png', PNG_BYTES);

    const result = await harness.publish.execute(
      { name: '插画', path: 'scratch/chart.png' },
      harness.ctx,
    );

    expect(result.output).toContain(`${DEFAULT_OUTPUT_DIRNAME}/插画.png`);
  });

  /** `Bash` 生成到一个没有后缀的临时名下，是这条链上最常见的形态。 */
  it('来源也没有扩展名：按内容的魔数补', async () => {
    harness = makeHarness('ext-from-bytes');
    seedBytes(harness.base, 'scratch/tmp-8f3a', PNG_BYTES);

    await harness.publish.execute({ name: '插画', path: 'scratch/tmp-8f3a' }, harness.ctx);

    expect(diskBytes(harness.base, `${DEFAULT_OUTPUT_DIRNAME}/插画.png`)).toEqual(PNG_BYTES);
    const [entry] = await harness.library.search();
    expect(entry?.artifact.name).toBe('插画.png');
  });

  /** 名字自己带了扩展名 → 既有裁决原样成立，这一层不许插手。 */
  it('名字已经带了扩展名：一个字不动，哪怕内容说的是别的', async () => {
    harness = makeHarness('ext-declared-wins');
    seedBytes(harness.base, 'scratch/chart.png', PNG_BYTES);

    await harness.publish.execute({ name: '插画.bin', path: 'scratch/chart.png' }, harness.ctx);

    expect(harness.base.exists(`${DEFAULT_OUTPUT_DIRNAME}/插画.bin`)).toBe(true);
    expect(harness.base.exists(`${DEFAULT_OUTPUT_DIRNAME}/插画.bin.png`)).toBe(false);
    const [entry] = await harness.library.search();
    expect(entry?.artifact.name).toBe('插画.bin');
  });

  /** 草稿走的是同一条落盘实现，补名不该只在其中一件工具上生效。 */
  it('草稿同样补：两件工具共用同一条落盘实现', async () => {
    harness = makeHarness('ext-draft');

    const result = await harness.draft.execute(
      { name: '中间稿', contents: '%PDF-1.7\n只是个开头' },
      harness.ctx,
    );

    expect(result.ok).toBe(true);
    expect(harness.base.exists(`${DEFAULT_DRAFTS_DIRNAME}/中间稿.pdf`)).toBe(true);
    expect(result.output).toContain(`${DEFAULT_DRAFTS_DIRNAME}/中间稿.pdf`);
  });

  /**
   * **分段写的中间态一个名字都不许改。**
   *
   * `AppendLedger` 的键是名字，落点也是名字算出来的。第一段就按半截字节认出格式并改名的话，
   * 后面几段仍按原名去接——于是盘上分裂成两个文件，第二段起的内容接在一个空的开头上，
   * 最后交付出去的是残缺的那一份，而**没有任何一处会报错**。
   *
   * 这里第一段刻意以 `%PDF-` 开头（认得出的魔数），中间态若参与补名，这条用例就红。
   */
  it('分段写：中间态不补名，几段接在同一个名字上', async () => {
    harness = makeHarness('ext-append');
    const publish = (input: Record<string, unknown>): Promise<{ readonly ok: boolean }> =>
      harness?.publish.execute(input, harness.ctx) as Promise<{ readonly ok: boolean }>;

    await publish({ name: '报告', contents: '%PDF-1.7 第一段', append: true });
    await publish({ name: '报告', contents: '，第二段', append: true });
    const result = await publish({ name: '报告' });

    expect(result.ok).toBe(true);
    expect(harness.base.disk(`${DEFAULT_OUTPUT_DIRNAME}/报告`)).toBe('%PDF-1.7 第一段，第二段');
    const [entry] = await harness.library.search();
    expect(entry?.artifact.name).toBe('报告');
    // 名字没补，但**类型仍然认得出来**——两层防线各管各的那一半，界面照样预览得了。
    expect(entry?.artifact.mediaType).toBe('application/pdf');
  });
});

describe('格式答不出来时，不静默', () => {
  /**
   * 文本没有魔数，这一层**不猜**——`随手记` 照原样落盘。但回执必须说出「它没有扩展名」，
   * 否则调用方拿不到任何信号，而这正是事故里那条静默成功的路。
   *
   * 断言的是「回执提到扩展名这件事」，不是措辞：它是这条路上唯一的可观察行为。
   */
  it('文本内容、名字也没扩展名：照原样落盘，但回执里把这件事说出口', async () => {
    harness = makeHarness('ext-unknown');

    const result = await harness.publish.execute(
      { name: '随手记', contents: '这是一段正文。' },
      harness.ctx,
    );

    expect(result.ok).toBe(true);
    expect(harness.base.disk(`${DEFAULT_OUTPUT_DIRNAME}/随手记`)).toBe('这是一段正文。');
    expect(result.output).toContain('扩展名');
    // 名字与内容都答不出格式：回执里不得出现任何一个媒体类型——那是另一条路的话。
    expect(result.output).not.toMatch(/\b(?:image|application|text|audio|video)\/[\w.+-]+/);
  });

  /** 名字带了扩展名的正常交付**不该**被这句提醒打扰——噪音会让它失去意义。 */
  it('名字带了扩展名：回执里没有这句提醒', async () => {
    harness = makeHarness('ext-quiet');

    const result = await harness.publish.execute(
      { name: '随手记.md', contents: '这是一段正文。' },
      harness.ctx,
    );

    expect(result.output).not.toContain('扩展名');
  });

  /**
   * **版本号的尾巴会骗过"有没有点"这个判据。**
   *
   * `方案 v2.1` 的点后面是 `1`。补名那一侧存疑不动是对的（改名不可逆），但如果出声
   * 那一侧也用同一个判据，这次交付就**既不补、也不出声**——事故换了个名字形态原样
   * 复活：盘上一个叫 `方案 v2.1` 的 PNG，用户双击打不开，而回执里一个字都没提。
   *
   * 类型那一层照旧兜着，因此界面仍预览得了：两层各兜一半，这条用例把两半都钉住。
   */
  it('名字末尾是版本号而不是扩展名：不改名，但照样出声', async () => {
    harness = makeHarness('ext-version-tail');
    seedBytes(harness.base, 'scratch/chart.png', PNG_BYTES);

    const result = await harness.publish.execute(
      { name: '方案 v2.1', path: 'scratch/chart.png' },
      harness.ctx,
    );

    expect(result.ok).toBe(true);
    expect(harness.base.exists(`${DEFAULT_OUTPUT_DIRNAME}/方案 v2.1`)).toBe(true);
    expect(result.output).toContain('扩展名');
    const [entry] = await harness.library.search();
    expect(entry?.artifact.name).toBe('方案 v2.1');
    expect(entry?.artifact.mediaType).toBe('image/png');
    /*
     * **提醒本身也不许说假话。** 这一格里格式是判出来了的（来源后缀与魔数两条都命中），
     * 只是名字没接住它——回执得说出判定结果，且**不能**说"预览不了"：同一句回执前半段
     * 刚报过 image，自相矛盾的提醒会被当成噪音。
     */
    expect(result.output).toContain('image/png');
    expect(result.output).not.toContain('预览不了');
  });
});

describe('补全之后的落点照样要过边界闸', () => {
  /**
   * **补名把落点换成了另一条路径，那条路径没验过。**
   *
   * `out/插画` 可写，不代表 `out/插画.png` 可写——后者可以是一条指向工作区之外的软链。
   * 少了补名之后那一次 `guardWritePath`，这次交付就会把字节写到工作区外面去，
   * 而模型给的名字里根本没有 `.png`：没有任何一处会说这件事发生过。
   */
  it('补出来的名字是一条越界软链：整次拒绝，工作区外那份一个字节不动', async () => {
    harness = makeHarness('ext-escapes');
    const outside = path.join(harness.base.base, 'outside.png');
    fs.writeFileSync(outside, '工作区之外的东西');
    seedBytes(harness.base, 'scratch/chart.png', PNG_BYTES);
    fs.mkdirSync(path.join(harness.base.root, DEFAULT_OUTPUT_DIRNAME), { recursive: true });
    fs.symlinkSync(outside, path.join(harness.base.root, DEFAULT_OUTPUT_DIRNAME, '插画.png'));

    const result = await harness.publish.execute(
      { name: '插画', path: 'scratch/chart.png' },
      harness.ctx,
    );

    expect(result.ok).toBe(false);
    expect(fs.readFileSync(outside, 'utf8')).toBe('工作区之外的东西');
    expect(await harness.library.search()).toEqual([]);
    // 拒绝话术必须说出那个名字是工具补的——调用方给的是 `插画`，它改不动这个 `.png`。
    expect(result.output).toContain('插画.png');
  });
});

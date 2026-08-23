import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { DEFAULT_OUTPUT_DIRNAME, collectOutputDir, isArtifactError } from '@/artifact';

import { bytesOf, makeLibraryFixture, originOf, type LibraryFixture } from './support';

/**
 * design D4「版本链」。
 *
 * 本文件的每一条都在同一个取舍上打转：**宁可多列，不可错并**。
 * 错并的代价是用户**看不见**其中一份东西，而那与「它根本没被产出」在界面上
 * 一模一样；多列的代价只是列表里多一行，一眼就能看出来。
 */
let fixture: LibraryFixture | undefined;

afterEach(() => {
  fixture?.cleanup();
  fixture = undefined;
});

async function collectInto(current: LibraryFixture, sessionId: string): Promise<void> {
  await collectOutputDir({
    library: current.library,
    fs: current.fs,
    dir: path.join(current.root, DEFAULT_OUTPUT_DIRNAME),
    origin: { sessionId, runId: `run-of-${sessionId}` },
  });
}

describe('声明式取代关系', () => {
  it('默认只呈现每条链的最新一环，中间环节不占列表', async () => {
    fixture = makeLibraryFixture('heads');
    const v1 = await fixture.library.publish({
      content: bytesOf('v1'),
      name: 'plan.md',
      origin: originOf(),
    });
    const v2 = await fixture.library.publish({
      content: bytesOf('v2'),
      name: 'plan.md',
      origin: originOf(),
      supersedes: v1.id,
    });
    const v3 = await fixture.library.publish({
      content: bytesOf('v3'),
      name: 'plan.md',
      origin: originOf(),
      supersedes: v2.id,
    });

    const heads = await fixture.library.search();

    expect(heads.map((entry) => entry.artifact.id)).toEqual([v3.id]);
    expect(heads[0]?.artifact.supersedes).toBe(v2.id);
  });

  it('历史版本可显式展开，由新到旧，且中间环节标着「已被取代」', async () => {
    fixture = makeLibraryFixture('history');
    const v1 = await fixture.library.publish({
      content: bytesOf('v1'),
      name: 'plan.md',
      origin: originOf(),
    });
    const v2 = await fixture.library.publish({
      content: bytesOf('v2'),
      name: 'plan.md',
      origin: originOf(),
      supersedes: v1.id,
    });

    const chain = await fixture.library.history(v2.id);
    const expanded = await fixture.library.search({ includeHistory: true });

    expect(chain.map((entry) => entry.artifact.id)).toEqual([v2.id, v1.id]);
    expect(expanded.map((entry) => entry.artifact.id).sort()).toEqual([v1.id, v2.id].sort());
    expect(chain.map((entry) => entry.superseded)).toEqual([false, true]);
  });

  it('取代一个不存在的产物当场被拒——断掉的链比多列一行更糟', async () => {
    fixture = makeLibraryFixture('dangling');

    const failure = await fixture.library
      .publish({
        content: bytesOf('x'),
        name: 'a.txt',
        origin: originOf(),
        supersedes: 'art-does-not-exist',
      })
      .catch((error: unknown) => error);

    expect(isArtifactError(failure) && failure.code).toBe('SUPERSEDES_NOT_FOUND');
  });

  it('两个产物取代同一个旧版时并列呈现两条链，而不是被合成一条', async () => {
    fixture = makeLibraryFixture('fork');
    const base = await fixture.library.publish({
      content: bytesOf('base'),
      name: 'plan.md',
      origin: originOf(),
    });
    const left = await fixture.library.publish({
      content: bytesOf('left'),
      name: 'plan.md',
      origin: originOf(),
      supersedes: base.id,
    });
    const right = await fixture.library.publish({
      content: bytesOf('right'),
      name: 'plan.md',
      origin: originOf(),
      supersedes: base.id,
    });

    const heads = await fixture.library.search();

    expect(heads.map((entry) => entry.artifact.id).sort()).toEqual([left.id, right.id].sort());
    expect((await fixture.library.history(left.id)).map((entry) => entry.artifact.id)).toEqual([
      left.id,
      base.id,
    ]);
  });
});

describe('不推断取代关系', () => {
  it('同名但未声明取代时并列呈现——不按文件名合并', async () => {
    fixture = makeLibraryFixture('same-name');
    const first = await fixture.library.publish({
      content: bytesOf('甲'),
      name: 'plan.md',
      origin: originOf(),
    });
    const second = await fixture.library.publish({
      content: bytesOf('乙'),
      name: 'plan.md',
      origin: originOf(),
    });

    const heads = await fixture.library.search();

    expect(heads.map((entry) => entry.artifact.id).sort()).toEqual([first.id, second.id].sort());
    expect(heads.every((entry) => entry.artifact.supersedes === undefined)).toBe(true);
  });

  it('内容几乎相同也不合并——相似度不是判据，一个字都不是', async () => {
    fixture = makeLibraryFixture('similar');
    await fixture.library.publish({
      content: bytesOf('这是一份很长的报告正文，前面完全一致，只有末尾差一个字：甲'),
      name: 'a.md',
      origin: originOf(),
    });
    await fixture.library.publish({
      content: bytesOf('这是一份很长的报告正文，前面完全一致，只有末尾差一个字：乙'),
      name: 'b.md',
      origin: originOf(),
    });

    expect(await fixture.library.search()).toHaveLength(2);
  });

  it('内容完全相同（同一份摘要）也不合并：两次交付是两回事', async () => {
    fixture = makeLibraryFixture('identical');
    const content = bytesOf('一模一样');
    await fixture.library.publish({ content, name: 'a.md', origin: originOf() });
    await fixture.library.publish({ content, name: 'b.md', origin: originOf() });

    const heads = await fixture.library.search();

    expect(heads).toHaveLength(2);
    expect(heads[0]?.artifact.digest).toBe(heads[1]?.artifact.digest);
  });
});

describe('收录时的自动串联：同会话同名才算', () => {
  it('同一会话内同名再次收录自动串上取代关系', async () => {
    fixture = makeLibraryFixture('auto-same-session');
    fixture.file('out/plan.md', '第一版');
    await collectInto(fixture, 'sess-A');
    fixture.file('out/plan.md', '第二版');
    await collectInto(fixture, 'sess-A');

    const heads = await fixture.library.search();

    expect(heads).toHaveLength(1);
    expect(heads[0]?.artifact.supersedes).toBeDefined();
    expect(await fixture.library.search({ includeHistory: true })).toHaveLength(2);
  });

  it('跨会话的同名产物不自动串联：它作为独立产物并列存在', async () => {
    fixture = makeLibraryFixture('auto-cross-session');
    fixture.file('out/plan.md', '第一版');
    await collectInto(fixture, 'sess-A');
    fixture.file('out/plan.md', '另一个会话的版本');
    await collectInto(fixture, 'sess-B');

    const heads = await fixture.library.search();

    expect(heads).toHaveLength(2);
    expect(heads.every((entry) => entry.artifact.supersedes === undefined)).toBe(true);
  });

  it('同会话内不同名的两个文件各自独立，不会被串成一条链', async () => {
    fixture = makeLibraryFixture('auto-different-name');
    fixture.file('out/plan.md', 'x');
    fixture.file('out/report.csv', 'y');

    await collectInto(fixture, 'sess-A');

    const heads = await fixture.library.search();
    expect(heads).toHaveLength(2);
    expect(heads.every((entry) => entry.artifact.supersedes === undefined)).toBe(true);
  });

  it('第三次收录接在第二版之后，而不是回头去接第一版', async () => {
    fixture = makeLibraryFixture('auto-third');
    fixture.file('out/plan.md', '一');
    await collectInto(fixture, 'sess-A');
    fixture.file('out/plan.md', '二');
    await collectInto(fixture, 'sess-A');
    fixture.file('out/plan.md', '三');
    await collectInto(fixture, 'sess-A');

    const chain = await fixture.library.history(
      (await fixture.library.search())[0]?.artifact.id ?? '',
    );

    expect(chain).toHaveLength(3);
    expect(chain.map((entry) => entry.artifact.supersedes)).toEqual([
      chain[1]?.artifact.id,
      chain[2]?.artifact.id,
      undefined,
    ]);
  });
});

import fs from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { isArtifactError } from '@/artifact';
import { explainLookup, projectRecords, rebuildArtifactIndex, salvageIndex } from '@/library';
import { createLocalEventStore } from '@/store';
import type { ArtifactRecord } from '@/artifact';

import { bytesOf, makeLibraryFixture, originOf, type LibraryFixture } from '../artifact/support';

/**
 * design D5「只追加的索引 + 内容寻址存储」与 D7「清理只删内容，保留墓碑」。
 *
 * 只追加换来的是可被文本工具直接查看、可增量同步、易于修复；代价是「当前状态」
 * 要靠回放得出。本文件同时钉住这两半：**写进去的记录一条都不会被回头改掉**，
 * 以及**回放出来的视图能把「已清理」与「不存在」分开**。
 */
let fixture: LibraryFixture | undefined;

afterEach(() => {
  fixture?.cleanup();
  fixture = undefined;
});

/** 直接读索引分片的原始文本：断言「只追加」必须看盘上真实的字节。 */
function indexFile(current: LibraryFixture): string {
  return path.join(current.libraryDir, 'index', 'events-00000.jsonl');
}

/**
 * 把第 `at` 行换成一段**以换行符正常收尾**的坏 JSON。
 *
 * 收尾的换行符是关键：它把"这次写入完整落了盘、内容本身是坏的"与
 * "写到一半被打断"分开——存储层只赦免后者，且只赦免末片的最后一行。
 */
function corruptLine(current: LibraryFixture, at: number): void {
  const lines = fs.readFileSync(indexFile(current), 'utf8').split('\n');
  lines[at] = '{"seq":1,"value":{"op":"pub';
  fs.writeFileSync(indexFile(current), lines.join('\n'));
}

describe('索引只追加', () => {
  it('清理不改写已有记录，只在末尾追加一条墓碑', async () => {
    fixture = makeLibraryFixture('append-only');
    const artifact = await fixture.library.publish({
      content: bytesOf('过期的东西'),
      name: 'old.txt',
      origin: originOf(),
    });
    const before = fs.readFileSync(indexFile(fixture), 'utf8');

    fixture.clock += 40 * 24 * 60 * 60 * 1000;
    await fixture.library.sweep();
    const after = fs.readFileSync(indexFile(fixture), 'utf8');

    expect(after.startsWith(before)).toBe(true);
    const records = await fixture.records();
    expect(records.map((record) => record.op)).toEqual(['publish', 'tombstone']);
    expect(records[0]).toMatchObject({ op: 'publish', artifact: { id: artifact.id } });
  });

  it('标记保留也是追加一条记录，不是回头改那条发布记录', async () => {
    fixture = makeLibraryFixture('pin-append');
    const artifact = await fixture.library.publish({
      content: bytesOf('x'),
      name: 'a.txt',
      origin: originOf(),
    });

    await fixture.library.pin(artifact.id);

    const records = await fixture.records();
    const published = records[0];
    expect(records.map((record) => record.op)).toEqual(['publish', 'pin']);
    // 发布记录里压根没有这个标记：标记是后来那条记录带来的，不是把它改出来的。
    expect(published?.op === 'publish' && Object.hasOwn(published.artifact, 'pinned')).toBe(false);
    expect((await fixture.library.search())[0]?.pinned).toBe(true);
  });

  it('回放是纯函数：同一串记录任何时候投影出同一个视图', async () => {
    fixture = makeLibraryFixture('replay');
    await fixture.library.publish({ content: bytesOf('x'), name: 'a', origin: originOf() });
    const records = await fixture.records();

    const first = projectRecords(records);
    const second = projectRecords(records);

    expect(first).toEqual(second);
    expect(first).toHaveLength(1);
  });

  it('指向未知标识的墓碑被丢弃，不会凭空造出一条什么都答不出的空壳', () => {
    const records: ArtifactRecord[] = [
      { op: 'tombstone', id: 'art-ghost', at: 1, reason: 'expired' },
      { op: 'pin', id: 'art-ghost', at: 2, pinned: true },
    ];

    expect(projectRecords(records)).toEqual([]);
  });

  it('别的工作区的记录不进本工作区的视图——索引被拼接过也一样', () => {
    fixture = makeLibraryFixture('foreign');
    const foreign: ArtifactRecord[] = [
      {
        op: 'publish',
        artifact: {
          id: 'art-x',
          workspaceId: 'ws-other',
          origin: { sessionId: 's', runId: 'r', via: 'publish' },
          name: 'secret.txt',
          labels: [],
          kind: 'other',
          mediaType: 'text/plain',
          bytes: 1,
          digest: 'd',
          locator: 'l',
          createdAt: 1,
        },
      },
    ];

    expect(projectRecords(foreign, { workspaceId: 'ws-1' })).toEqual([]);
    expect(projectRecords(foreign, { workspaceId: 'ws-other' })).toHaveLength(1);
  });
});

describe('已清理与不存在可区分', () => {
  it('已清理的产物元数据仍在，且能说出「为什么没了」', async () => {
    fixture = makeLibraryFixture('cleaned');
    const artifact = await fixture.library.publish({
      content: bytesOf('内容'),
      name: 'report.pdf',
      origin: originOf(),
    });

    fixture.clock += 40 * 24 * 60 * 60 * 1000;
    await fixture.library.sweep();
    const lookup = await fixture.library.get(artifact.id);

    expect(lookup.kind).toBe('cleaned');
    expect(lookup.kind === 'cleaned' ? lookup.entry.artifact.name : '').toBe('report.pdf');
    expect(explainLookup(lookup)).toContain('已过期清理');
  });

  it('从未存在过的标识回「不存在」，与「已清理」是两个分支两种说法', async () => {
    fixture = makeLibraryFixture('missing');

    const lookup = await fixture.library.get('art-never');

    expect(lookup.kind).toBe('missing');
    expect(explainLookup(lookup)).toContain('不存在');
    expect(explainLookup(lookup)).not.toContain('已过期清理');
  });

  it('取内容时两者抛不同的码：调用方据码分流，不必去匹配文案', async () => {
    fixture = makeLibraryFixture('fetch-codes');
    const artifact = await fixture.library.publish({
      content: bytesOf('x'),
      name: 'a.txt',
      origin: originOf(),
    });
    fixture.clock += 40 * 24 * 60 * 60 * 1000;
    await fixture.library.sweep();

    const cleaned = await fixture.library.fetch(artifact.id).catch((error: unknown) => error);
    const missing = await fixture.library.fetch('art-never').catch((error: unknown) => error);

    expect(isArtifactError(cleaned) && cleaned.code).toBe('ARTIFACT_CLEANED');
    expect(isArtifactError(missing) && missing.code).toBe('ARTIFACT_NOT_FOUND');
  });
});

describe('索引损坏后的重建', () => {
  it('索引完好时抢救出全部记录，且明说「没坏」', async () => {
    fixture = makeLibraryFixture('salvage-clean');
    await fixture.library.publish({ content: bytesOf('一'), name: 'a.txt', origin: originOf() });
    await fixture.library.publish({ content: bytesOf('二'), name: 'b.txt', origin: originOf() });

    const salvaged = await salvageIndex(
      createLocalEventStore<ArtifactRecord>({ root: fixture.libraryDir }),
      'index',
    );

    expect(salvaged.corrupt).toBe(false);
    expect(salvaged.records).toHaveLength(2);
  });

  it('末尾半截行只丢那半截：它之前的记录一条不少地被抢救出来，且明说「没坏」', async () => {
    fixture = makeLibraryFixture('salvage-torn-tail');
    await fixture.library.publish({ content: bytesOf('一'), name: 'a.txt', origin: originOf() });
    await fixture.library.publish({ content: bytesOf('二'), name: 'b.txt', origin: originOf() });
    fs.appendFileSync(indexFile(fixture), '{"seq":3,"value":{"op":"pub');

    const salvaged = await salvageIndex(
      createLocalEventStore<ArtifactRecord>({ root: fixture.libraryDir }),
      'index',
    );

    // 末片的最后一行残缺是**正常截断**（存储层 design §8）：进程被杀时唯一可能
    // 被撕裂的位置就是最后一次写入的末尾。把它当作损坏拒掉整片，一次写入被打断
    // 就会让前面所有完好的记录一起读不出来。
    expect(salvaged.corrupt).toBe(false);
    expect(
      salvaged.records.map((record) => record.op === 'publish' && record.artifact.name),
    ).toEqual(['a.txt', 'b.txt']);
  });

  it('末行之外的位置损坏时照旧 fail-closed：抢救如实报告「坏了、一条都没读到」，而不是抛异常', async () => {
    fixture = makeLibraryFixture('salvage-corrupt-middle');
    await fixture.library.publish({ content: bytesOf('一'), name: 'a.txt', origin: originOf() });
    await fixture.library.publish({ content: bytesOf('二'), name: 'b.txt', origin: originOf() });
    // 有换行符收尾 = 这次写入完整落了盘，坏的是内容本身，不是被截断。
    corruptLine(fixture, 1);

    const salvaged = await salvageIndex(
      createLocalEventStore<ArtifactRecord>({ root: fixture.libraryDir }),
      'index',
    );

    // 撕裂之外的损坏仍然拒掉整片：把它伪装成"读完了"，会让一次数据事故变成一场
    // 对着并不存在的 bug 的搜捕。这正是重建必须存在的理由——兜底不能指望索引还剩多少。
    expect(salvaged.corrupt).toBe(true);
    expect(salvaged.records).toEqual([]);
  });

  it('抢救不到时由内容寻址存储兜底：两份内容都被重建回来', async () => {
    fixture = makeLibraryFixture('salvage-fallback');
    await fixture.library.publish({ content: bytesOf('一'), name: 'a.txt', origin: originOf() });
    await fixture.library.publish({ content: bytesOf('二'), name: 'b.txt', origin: originOf() });
    // 第一行就坏掉，抢救一条都读不到——兜底路径要的正是这种"索引指望不上"的形态。
    corruptLine(fixture, 0);
    const salvaged = await salvageIndex(
      createLocalEventStore<ArtifactRecord>({ root: fixture.libraryDir }),
      'index',
    );

    const rebuilt = await rebuildArtifactIndex({
      workspaceId: 'ws-1',
      blobs: fixture.blobs,
      salvaged: salvaged.records,
    });

    expect(rebuilt.recovered).toBe(2);
    expect(projectRecords(rebuilt.records, { workspaceId: 'ws-1' })).toHaveLength(2);
  });

  it('索引全丢时能从内容寻址存储重建出摘要、大小与时间', async () => {
    fixture = makeLibraryFixture('rebuild');
    const artifact = await fixture.library.publish({
      content: bytesOf('还在盘上的内容'),
      name: 'a.txt',
      origin: originOf(),
    });
    fs.rmSync(fixture.libraryDir, { recursive: true, force: true });

    const rebuilt = await rebuildArtifactIndex({
      workspaceId: 'ws-1',
      blobs: fixture.blobs,
      newId: () => 'art-recovered',
    });
    const [entry] = projectRecords(rebuilt.records, { workspaceId: 'ws-1' });

    expect(rebuilt.recovered).toBe(1);
    expect(entry?.artifact.digest).toBe(artifact.digest);
    expect(entry?.artifact.bytes).toBe(artifact.bytes);
    expect(entry?.artifact.createdAt).toBeGreaterThan(0);
  });

  it('残骸标成 recovered：它不许伪装成一次真实发布', async () => {
    fixture = makeLibraryFixture('rebuild-via');
    await fixture.library.publish({ content: bytesOf('x'), name: 'a.txt', origin: originOf() });

    const rebuilt = await rebuildArtifactIndex({ workspaceId: 'ws-1', blobs: fixture.blobs });
    const [entry] = projectRecords(rebuilt.records, { workspaceId: 'ws-1' });

    expect(entry?.artifact.origin.via).toBe('recovered');
    expect(entry?.artifact.origin.runId).toBe('unknown');
  });

  it('抢救出来的记录已经提到的对象不再重复补一条残骸', async () => {
    fixture = makeLibraryFixture('rebuild-merge');
    await fixture.library.publish({ content: bytesOf('甲'), name: 'a.txt', origin: originOf() });
    await fixture.library.publish({ content: bytesOf('乙'), name: 'b.txt', origin: originOf() });
    const salvaged = (await fixture.records()).slice(0, 1);

    const rebuilt = await rebuildArtifactIndex({
      workspaceId: 'ws-1',
      blobs: fixture.blobs,
      salvaged,
      newId: () => 'art-recovered',
    });

    expect(rebuilt.recovered).toBe(1);
    expect(rebuilt.records).toHaveLength(2);
    expect(rebuilt.records[0]).toEqual(salvaged[0]);
  });

  it('后端没有枚举能力时明说重建不了，而不是假装盘上什么都没有', async () => {
    const failure = await rebuildArtifactIndex({
      workspaceId: 'ws-1',
      blobs: { get: async () => new Uint8Array() },
    }).catch((error: unknown) => error);

    expect(isArtifactError(failure) && failure.code).toBe('BLOB_LIST_UNSUPPORTED');
  });
});

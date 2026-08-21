import fs from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { isArtifactError } from '@/artifact';
import { explainLookup, projectRecords } from '@/library';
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

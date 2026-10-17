import { afterEach, describe, expect, it } from 'vitest';

import { isArtifactError, type ArtifactError, type ArtifactRecord } from '@/artifact';
import {
  DEFAULT_RETENTION_POLICY,
  assertRetentionPolicy,
  createArtifactLibrary,
  explainLookup,
} from '@/library';
import type { RetentionPolicy } from '@/library';
import { createLocalEventStore } from '@topos/core/testing';

import { bytesOf, makeLibraryFixture, originOf, type LibraryFixture } from '../artifact/support';

/**
 * design D7「保留策略」。
 *
 * 清理规则必须**可预测**——用户能事先说得出「我的东西什么时候会没」，才谈得上
 * 信任这个资料库。因此本文件的每条用例都把时钟推到一个确定的点，
 * 断言的是「谁被清理了、为什么」，而不是「大概清掉了一些」。
 */
let fixture: LibraryFixture | undefined;

afterEach(() => {
  fixture?.cleanup();
  fixture = undefined;
});

const DAY = 24 * 60 * 60 * 1000;

const POLICY: RetentionPolicy = {
  maxAgeMs: 10 * DAY,
  supersededMaxAgeMs: 2 * DAY,
  maxCount: 3,
  maxBytes: 1024,
};

describe('三类上限', () => {
  it('超过时间上限的被清理，未超的原样留着', async () => {
    fixture = makeLibraryFixture('by-age');
    const old = await fixture.library.publish({
      content: bytesOf('旧'),
      name: 'old.txt',
      origin: originOf(),
    });
    fixture.clock += 9 * DAY;
    const fresh = await fixture.library.publish({
      content: bytesOf('新'),
      name: 'new.txt',
      origin: originOf(),
    });

    fixture.clock += 2 * DAY;
    const report = await fixture.library.sweep({ policy: POLICY });

    expect(report.evicted).toEqual([{ id: old.id, reason: 'expired' }]);
    expect((await fixture.library.get(fresh.id)).kind).toBe('available');
  });

  it('数量超上限时按时间淘汰：最旧的先走', async () => {
    fixture = makeLibraryFixture('by-count');
    const ids: string[] = [];
    for (const label of ['一', '二', '三', '四', '五']) {
      const artifact = await fixture.library.publish({
        content: bytesOf(label),
        name: `${label}.txt`,
        origin: originOf(),
      });
      ids.push(artifact.id);
      fixture.clock += 1000;
    }

    const report = await fixture.library.sweep({ policy: POLICY });

    expect(report.evicted.map((eviction) => eviction.id)).toEqual([ids[0], ids[1]]);
    expect(report.evicted.every((eviction) => eviction.reason === 'count-limit')).toBe(true);
    expect(await fixture.library.search({ includeCleaned: false })).toHaveLength(3);
  });

  it('总大小超上限时同样按时间淘汰，直到降到上限之下', async () => {
    fixture = makeLibraryFixture('by-size');
    const ids: string[] = [];
    for (const index of [0, 1, 2]) {
      const artifact = await fixture.library.publish({
        content: new Uint8Array(400).fill(index + 1),
        name: `blob-${index}.bin`,
        origin: originOf(),
      });
      ids.push(artifact.id);
      fixture.clock += 1000;
    }

    const report = await fixture.library.sweep({ policy: POLICY });

    expect(report.evicted).toEqual([{ id: ids[0], reason: 'size-limit' }]);
    expect(await fixture.library.search({ includeCleaned: false })).toHaveLength(2);
  });
});

describe('被取代的历史版本适用更短的保留期', () => {
  it('同一时刻创建的两个版本，历史版本先被清理，最新一环留着', async () => {
    fixture = makeLibraryFixture('superseded');
    const v1 = await fixture.library.publish({
      content: bytesOf('第一版'),
      name: 'plan.md',
      origin: originOf(),
    });
    const v2 = await fixture.library.publish({
      content: bytesOf('第二版'),
      name: 'plan.md',
      origin: originOf(),
      supersedes: v1.id,
    });

    // 推进到「超过历史版本的 2 天，但没超过常规的 10 天」这个区间。
    fixture.clock += 3 * DAY;
    const report = await fixture.library.sweep({ policy: POLICY });

    expect(report.evicted).toEqual([{ id: v1.id, reason: 'superseded-expired' }]);
    expect((await fixture.library.get(v2.id)).kind).toBe('available');
  });

  it('历史版本的保留期不得长于常规保留期——配反了当场拒绝', () => {
    const failure = ((): unknown => {
      try {
        return assertRetentionPolicy({ ...POLICY, supersededMaxAgeMs: 20 * DAY });
      } catch (error: unknown) {
        return error;
      }
    })();

    expect(isArtifactError(failure) && failure.code).toBe('INVALID_ARTIFACT_INPUT');
  });

  it('缺省策略本身就满足「历史版本更短」这条不变量', () => {
    expect(DEFAULT_RETENTION_POLICY.supersededMaxAgeMs).toBeLessThan(
      DEFAULT_RETENTION_POLICY.maxAgeMs,
    );
    expect(assertRetentionPolicy(DEFAULT_RETENTION_POLICY)).toBe(DEFAULT_RETENTION_POLICY);
  });
});

describe('标记保留的产物永不被自动清理', () => {
  it('已经远超时间上限，只要标着保留就一动不动', async () => {
    fixture = makeLibraryFixture('pinned-age');
    const artifact = await fixture.library.publish({
      content: bytesOf('要留着'),
      name: 'keep.txt',
      origin: originOf(),
    });
    await fixture.library.pin(artifact.id);

    fixture.clock += 365 * DAY;
    const report = await fixture.library.sweep({ policy: POLICY });

    expect(report.evicted).toEqual([]);
    expect((await fixture.library.get(artifact.id)).kind).toBe('available');
  });

  it('数量与大小淘汰同样跳过它——它计入总量，但永远不入选', async () => {
    fixture = makeLibraryFixture('pinned-count');
    const first = await fixture.library.publish({
      content: bytesOf('一'),
      name: '一.txt',
      origin: originOf(),
    });
    await fixture.library.pin(first.id);
    const rest: string[] = [];
    for (const label of ['二', '三', '四', '五']) {
      fixture.clock += 1000;
      rest.push(
        (
          await fixture.library.publish({
            content: bytesOf(label),
            name: `${label}.txt`,
            origin: originOf(),
          })
        ).id,
      );
    }

    const report = await fixture.library.sweep({ policy: POLICY });

    expect(report.evicted.map((eviction) => eviction.id)).toEqual([rest[0], rest[1]]);
    expect((await fixture.library.get(first.id)).kind).toBe('available');
  });

  it('取消标记之后它就回到淘汰名单里', async () => {
    fixture = makeLibraryFixture('unpin');
    const artifact = await fixture.library.publish({
      content: bytesOf('x'),
      name: 'a.txt',
      origin: originOf(),
    });
    await fixture.library.pin(artifact.id);
    fixture.clock += 30 * DAY;
    await fixture.library.pin(artifact.id, false);

    const report = await fixture.library.sweep({ policy: POLICY });

    expect(report.evicted).toEqual([{ id: artifact.id, reason: 'expired' }]);
  });
});

describe('清理只删内容', () => {
  it('内容从对象存储里消失，索引记录留成墓碑并说得出原因', async () => {
    fixture = makeLibraryFixture('content-only');
    const artifact = await fixture.library.publish({
      content: bytesOf('会被清掉的内容'),
      name: 'a.txt',
      origin: originOf(),
    });

    fixture.clock += 30 * DAY;
    const report = await fixture.library.sweep({ policy: POLICY });

    expect(report.removedBlobs).toEqual([artifact.locator]);
    expect(await fixture.blobs.stat(artifact.locator)).toBeUndefined();
    expect(explainLookup(await fixture.library.get(artifact.id))).toContain('已过期清理');
  });

  it('去重下别人还引着的对象不许删——否则清一个历史版本会顺手毁掉可用的最新版', async () => {
    fixture = makeLibraryFixture('shared-blob');
    const content = bytesOf('两个版本内容一模一样');
    const v1 = await fixture.library.publish({
      content,
      name: 'plan.md',
      origin: originOf(),
    });
    fixture.clock += 5 * DAY;
    const v2 = await fixture.library.publish({
      content,
      name: 'plan.md',
      origin: originOf(),
      supersedes: v1.id,
    });

    fixture.clock += 3 * DAY;
    const report = await fixture.library.sweep({ policy: POLICY });

    expect(report.evicted).toEqual([{ id: v1.id, reason: 'superseded-expired' }]);
    expect(report.removedBlobs).toEqual([]);
    expect(new TextDecoder().decode(await fixture.library.fetch(v2.id))).toBe(
      '两个版本内容一模一样',
    );
  });

  it('已经清理过的产物不会被再清理一次，索引也不会长出第二块墓碑', async () => {
    fixture = makeLibraryFixture('idempotent-sweep');
    await fixture.library.publish({ content: bytesOf('x'), name: 'a.txt', origin: originOf() });
    fixture.clock += 30 * DAY;
    await fixture.library.sweep({ policy: POLICY });

    const second = await fixture.library.sweep({ policy: POLICY });

    expect(second.evicted).toEqual([]);
    expect((await fixture.records()).filter((record) => record.op === 'tombstone')).toHaveLength(1);
  });

  it('后端删不了对象时当场拒绝，绝不留下「记录说已清理、内容其实还在」的产物', async () => {
    fixture = makeLibraryFixture('no-delete');
    const current = fixture;
    // 对象存储后端不一定提供删除（只读镜像、合规归档），复现那种部署。
    const crippled = createArtifactLibrary({
      workspaceId: 'ws-1',
      index: createLocalEventStore<ArtifactRecord>({ root: current.libraryDir }),
      blobs: {
        put: current.blobs.put.bind(current.blobs),
        get: current.blobs.get.bind(current.blobs),
        stat: current.blobs.stat.bind(current.blobs),
      },
      now: () => current.clock,
    });
    const artifact = await crippled.publish({
      content: bytesOf('x'),
      name: 'a.txt',
      origin: originOf(),
    });
    fixture.clock += 30 * DAY;

    const failure = await crippled.sweep({ policy: POLICY }).catch((error: unknown) => error);

    expect(isArtifactError(failure) && failure.code).toBe('BLOB_DELETE_UNSUPPORTED');
    // 一条墓碑都没落下，内容也还在：失败停在「什么都没发生」而不是半途。
    expect((await current.records()).map((record) => record.op)).toEqual(['publish']);
    expect(await current.blobs.stat(artifact.locator)).toBeDefined();
  });
});

describe('保留策略与标记的边角', () => {
  it('三类上限都必须是正有限数：配成 0 或 Infinity 等于没有上限，当场拒绝', () => {
    const bad = (patch: Partial<RetentionPolicy>): unknown => {
      try {
        return assertRetentionPolicy({ ...POLICY, ...patch });
      } catch (error: unknown) {
        return error;
      }
    };

    for (const patch of [
      { maxAgeMs: 0 },
      { supersededMaxAgeMs: -1 },
      { maxCount: 0 },
      { maxBytes: Number.POSITIVE_INFINITY },
    ]) {
      expect(isArtifactError(bad(patch)) && (bad(patch) as ArtifactError).code).toBe(
        'INVALID_ARTIFACT_INPUT',
      );
    }
  });

  it('标记一个不存在的产物是错的：它会在索引里留下一条谁也对不上的记录', async () => {
    fixture = makeLibraryFixture('pin-missing');

    const failure = await fixture.library.pin('art-never').catch((error: unknown) => error);

    expect(isArtifactError(failure) && failure.code).toBe('ARTIFACT_NOT_FOUND');
    expect(await fixture.records()).toEqual([]);
  });

  it('可用的产物也说得出一句话——「可用」同样是一种结局，不是没有结局', async () => {
    fixture = makeLibraryFixture('explain-available');
    const artifact = await fixture.library.publish({
      content: bytesOf('x'),
      name: 'a.txt',
      origin: originOf(),
    });

    expect(explainLookup(await fixture.library.get(artifact.id))).toContain('可用');
  });
});

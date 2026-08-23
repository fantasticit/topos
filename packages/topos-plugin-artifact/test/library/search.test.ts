import { afterEach, describe, expect, it } from 'vitest';

import { isArtifactError, type Artifact } from '@/artifact';

import { bytesOf, makeLibraryFixture, originOf, type LibraryFixture } from '../artifact/support';

/**
 * design D6「资料库对模型可读」。
 *
 * 检索的两条硬要求：**只返回元数据**（否则一次检索就能把上下文灌爆），
 * **跨工作区一律拒绝**（与记忆接缝同一条约束）。其余是筛选维度是否够用的问题。
 */
let fixture: LibraryFixture | undefined;

afterEach(() => {
  fixture?.cleanup();
  fixture = undefined;
});

const DAY = 24 * 60 * 60 * 1000;

/** 铺一批各不相同的产物：类型、标签、时间与来源运行各占一维。 */
async function seed(current: LibraryFixture): Promise<readonly Artifact[]> {
  const made: Artifact[] = [];
  made.push(
    await current.library.publish({
      content: bytesOf('报告正文'),
      name: 'q1.pdf',
      description: '第一季度总结',
      labels: ['季报', '对外'],
      origin: originOf({ runId: 'run-A', sessionId: 'sess-A' }),
    }),
  );
  current.clock += DAY;
  made.push(
    await current.library.publish({
      content: bytesOf('a,b\n1,2\n'),
      name: 'rows.csv',
      labels: ['数据'],
      origin: originOf({ runId: 'run-B', sessionId: 'sess-A' }),
    }),
  );
  current.clock += DAY;
  made.push(
    await current.library.publish({
      content: bytesOf('print(1)'),
      name: 'build.py',
      labels: ['数据', '脚本'],
      origin: originOf({ runId: 'run-B', sessionId: 'sess-B' }),
    }),
  );
  return made;
}

describe('按条件检索', () => {
  it('默认按创建时间倒序返回，最近产出的排在最前', async () => {
    fixture = makeLibraryFixture('order');
    const [first, , third] = await seed(fixture);

    const found = await fixture.library.search();

    expect(found.map((entry) => entry.artifact.id)).toEqual([
      third?.id,
      found[1]?.artifact.id,
      first?.id,
    ]);
    expect(found[0]?.artifact.createdAt).toBeGreaterThan(found[2]?.artifact.createdAt ?? 0);
  });

  it('按类型筛选', async () => {
    fixture = makeLibraryFixture('by-kind');
    await seed(fixture);

    expect((await fixture.library.search({ kind: 'code' })).map((e) => e.artifact.name)).toEqual([
      'build.py',
    ]);
    expect((await fixture.library.search({ kind: 'data' })).map((e) => e.artifact.name)).toEqual([
      'rows.csv',
    ]);
  });

  it('按标签筛选，且多个标签是「全部命中」而不是「命中任一」', async () => {
    fixture = makeLibraryFixture('by-label');
    await seed(fixture);

    const single = await fixture.library.search({ labels: ['数据'] });
    const both = await fixture.library.search({ labels: ['数据', '脚本'] });

    expect(single.map((entry) => entry.artifact.name).sort()).toEqual(['build.py', 'rows.csv']);
    expect(both.map((entry) => entry.artifact.name)).toEqual(['build.py']);
  });

  it('按时间范围筛选，两端都是闭区间', async () => {
    fixture = makeLibraryFixture('by-time');
    const made = await seed(fixture);
    const second = made[1]?.createdAt ?? 0;

    const found = await fixture.library.search({ createdAfter: second, createdBefore: second });

    expect(found.map((entry) => entry.artifact.id)).toEqual([made[1]?.id]);
  });

  it('按来源运行与来源会话筛选——这是「这次运行产出了什么」的答案', async () => {
    fixture = makeLibraryFixture('by-origin');
    await seed(fixture);

    const byRun = await fixture.library.search({ runId: 'run-B' });
    const bySession = await fixture.library.search({ sessionId: 'sess-A' });

    expect(byRun.map((entry) => entry.artifact.name).sort()).toEqual(['build.py', 'rows.csv']);
    expect(bySession.map((entry) => entry.artifact.name).sort()).toEqual(['q1.pdf', 'rows.csv']);
  });

  it('文本匹配名称、描述与标签，大小写不敏感', async () => {
    fixture = makeLibraryFixture('by-text');
    await seed(fixture);

    expect((await fixture.library.search({ text: '季度' })).map((e) => e.artifact.name)).toEqual([
      'q1.pdf',
    ]);
    expect((await fixture.library.search({ text: 'Q1' })).map((e) => e.artifact.name)).toEqual([
      'q1.pdf',
    ]);
    expect((await fixture.library.search({ text: '脚本' })).map((e) => e.artifact.name)).toEqual([
      'build.py',
    ]);
  });

  it('条件叠加是收窄，不是并集', async () => {
    fixture = makeLibraryFixture('narrow');
    await seed(fixture);

    const found = await fixture.library.search({ kind: 'code', labels: ['数据'], runId: 'run-A' });

    expect(found).toEqual([]);
  });

  it('limit 截断的是排序之后的结果，因此拿到的是最近的那几个', async () => {
    fixture = makeLibraryFixture('limit');
    const made = await seed(fixture);

    const found = await fixture.library.search({ limit: 1 });

    expect(found.map((entry) => entry.artifact.id)).toEqual([made[2]?.id]);
  });
});

describe('检索只返回元数据', () => {
  it('结果里没有产物内容：一份 4 MiB 的产物，检索结果依然只有几百字节', async () => {
    fixture = makeLibraryFixture('metadata-only');
    const huge = new Uint8Array(4 * 1024 * 1024).fill(0x41);
    await fixture.library.publish({
      content: huge,
      name: 'huge.bin',
      origin: originOf(),
    });

    const found = await fixture.library.search();
    const serialized = JSON.stringify(found);

    expect(found).toHaveLength(1);
    expect(found[0]?.artifact.bytes).toBe(huge.byteLength);
    expect(serialized).not.toContain('AAAAAAAA');
    expect(serialized.length).toBeLessThan(2000);
  });

  it('条目在结构上就没有承载内容的位置——不是「没填」，是拿不到', async () => {
    fixture = makeLibraryFixture('no-content-field');
    await fixture.library.publish({
      content: bytesOf('机密正文'),
      name: 'a.txt',
      origin: originOf(),
    });

    const [entry] = await fixture.library.search();
    const keys = Object.keys(entry?.artifact ?? {});

    expect(keys).not.toContain('content');
    expect(JSON.stringify(entry)).not.toContain('机密正文');
  });
});

describe('跨工作区检索被拒绝', () => {
  it('指向另一个工作区时抛错，而不是返回空——返回空会让越权读起来像「那边什么都没有」', async () => {
    fixture = makeLibraryFixture('cross-workspace');
    await fixture.library.publish({ content: bytesOf('x'), name: 'a.txt', origin: originOf() });

    const failure = await fixture.library
      .search({ workspaceId: 'ws-other' })
      .catch((error: unknown) => error);

    expect(isArtifactError(failure) && failure.code).toBe('CROSS_WORKSPACE_DENIED');
  });

  it('指向本工作区时照常检索：拒绝的是越界，不是这个参数本身', async () => {
    fixture = makeLibraryFixture('same-workspace');
    await fixture.library.publish({ content: bytesOf('x'), name: 'a.txt', origin: originOf() });

    expect(await fixture.library.search({ workspaceId: 'ws-1' })).toHaveLength(1);
  });
});

describe('已清理的产物仍在检索结果里', () => {
  it('缺省包含墓碑，且状态标着「已清理」——用户要看到的是解释，不是空白', async () => {
    fixture = makeLibraryFixture('tombstone-visible');
    await fixture.library.publish({ content: bytesOf('x'), name: 'a.txt', origin: originOf() });
    fixture.clock += 40 * DAY;
    await fixture.library.sweep();

    const withTombstone = await fixture.library.search();
    const withoutTombstone = await fixture.library.search({ includeCleaned: false });

    expect(withTombstone.map((entry) => entry.status)).toEqual(['cleaned']);
    expect(withoutTombstone).toEqual([]);
  });
});

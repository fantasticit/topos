/**
 * 运行索引：`runId` → 这次运行落在哪个用户 / 工作区 / 会话。
 *
 * 它守的是一件在别处**根本记不下来**的事实：运行标识只活在帧头与 `run.started` 里，
 * 两者都是在途的；落盘的会话事件不含运行标识（也不该含——一个会话跑很多次运行）。
 * 没有这一面，"按运行标识找回现场"就只能由每个宿主自建一份，且互不相通。
 *
 * 四条被钉死的语义：
 *  1. 查不到是**正常状态**，返回"不存在"而不是崩；
 *  2. 内容损坏与"不存在"必须可分辨——把损坏伪装成不存在，会把一次数据事故
 *     变成一场对着不存在的 bug 的搜捕；
 *  3. 运行标识会被拼进文档键，越界形态在**碰文件系统之前**就被拒；
 *  4. 它只用 `DocStore` 的读写两个方法，因此换存储后端时不需要任何适配。
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { StoreError, createLocalDocStore, createRunIndex, runIndexKey } from '@/store';
import type { DocKey, DocStore, RunLocation } from '@/store';

let root = '';

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'topos-run-index-'));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const LOCATION: RunLocation = {
  runId: 'r-1',
  userId: 'u1',
  workspaceId: 'w1',
  sessionId: 's1',
  startedAt: 1_700_000_000_000,
};

/** 只有读写两个方法的内存文档面：证明索引不依赖 `DocStore` 的其余部分。 */
function memoryDocs(): Pick<DocStore, 'read' | 'write'> & {
  readonly entries: Map<DocKey, string>;
} {
  const entries = new Map<DocKey, string>();
  return {
    entries,
    async read(key: DocKey): Promise<string | null> {
      return entries.get(key) ?? null;
    },
    async write(key: DocKey, contents: string): Promise<void> {
      entries.set(key, contents);
    },
  };
}

describe('store/run-index 登记与查回', () => {
  it('登记之后，只凭运行标识就能查回四层落点', async () => {
    const index = createRunIndex(createLocalDocStore({ root }));

    await index.register(LOCATION);

    expect(await index.lookup('r-1')).toEqual(LOCATION);
  });

  it('索引跨进程存活：另起一份索引对象照样读得到', async () => {
    await createRunIndex(createLocalDocStore({ root })).register(LOCATION);

    // 新对象、新 DocStore 实例，只有磁盘是共享的——索引不得是进程内的一张表。
    const reopened = createRunIndex(createLocalDocStore({ root }));

    expect(await reopened.lookup('r-1')).toEqual(LOCATION);
  });

  it('查不到时给出"不存在"，不是崩溃', async () => {
    const index = createRunIndex(createLocalDocStore({ root }));

    expect(await index.lookup('从来没跑过')).toBeNull();
  });

  it('同一个运行标识重复登记以最后一次为准（后写胜，与 DocStore 同语义）', async () => {
    const index = createRunIndex(createLocalDocStore({ root }));

    await index.register(LOCATION);
    await index.register({ ...LOCATION, sessionId: 's2', startedAt: 1_700_000_000_001 });

    expect(await index.lookup('r-1')).toEqual({
      ...LOCATION,
      sessionId: 's2',
      startedAt: 1_700_000_000_001,
    });
  });

  it('只用到 DocStore 的读与写：换一个只实现这两个方法的后端也能跑通', async () => {
    const docs = memoryDocs();
    const index = createRunIndex(docs);

    await index.register(LOCATION);

    expect(await index.lookup('r-1')).toEqual(LOCATION);
    expect([...docs.entries.keys()]).toEqual([runIndexKey('r-1')]);
  });
});

describe('store/run-index 越界与损坏', () => {
  it.each([
    ['路径穿越', '../../etc/passwd'],
    ['含分隔符', 'a/b'],
    ['空串', ''],
    ['父目录', '..'],
  ])('运行标识为%s时，登记在碰文件系统之前就被拒', async (_label, runId) => {
    const index = createRunIndex(createLocalDocStore({ root }));

    await expect(index.register({ ...LOCATION, runId })).rejects.toBeInstanceOf(StoreError);
  });

  it('同样越界的运行标识拿去查，得到的是"不存在"而不是异常', async () => {
    const index = createRunIndex(createLocalDocStore({ root }));

    // 查询入参多半来自命令行，把它变成一次抛异常没有意义——那就是查不到。
    expect(await index.lookup('../../etc/passwd')).toBeNull();
  });

  it('落点字段残缺的登记同样被拒：写进去就成了一条查回来必然损坏的记录', async () => {
    const index = createRunIndex(createLocalDocStore({ root }));

    await expect(index.register({ ...LOCATION, sessionId: '' })).rejects.toBeInstanceOf(StoreError);
  });

  it('内容损坏与"不存在"可分辨：损坏抛错，且错误里指出是哪一条', async () => {
    const docs = createLocalDocStore({ root });
    await docs.write(runIndexKey('r-broken'), '{ 半截');
    const index = createRunIndex(docs);

    await expect(index.lookup('r-broken')).rejects.toMatchObject({ code: 'CORRUPT_DOC' });
  });

  it.each([
    ['顶层不是对象', JSON.stringify([1, 2, 3])],
    ['落点字段缺失', JSON.stringify({ runId: 'r-partial' })],
    ['起跑时刻不是有限数值', JSON.stringify({ ...LOCATION, startedAt: '刚刚' })],
  ])('%s 也算损坏，不被当成"不存在"悄悄咽掉', async (_label, contents) => {
    const docs = createLocalDocStore({ root });
    await docs.write(runIndexKey('r-partial'), contents);
    const index = createRunIndex(docs);

    await expect(index.lookup('r-partial')).rejects.toMatchObject({ code: 'CORRUPT_DOC' });
  });

  it('起跑时刻不是有限数值的登记同样被拒：写进去就是一条读不回来的记录', async () => {
    const index = createRunIndex(createLocalDocStore({ root }));

    await expect(index.register({ ...LOCATION, startedAt: Number.NaN })).rejects.toMatchObject({
      code: 'INVALID_ARGUMENT',
    });
  });

  it('未知字段一律忽略：将来多写一个字段，今天的读者照样读得懂', async () => {
    const docs = createLocalDocStore({ root });
    await docs.write(runIndexKey('r-1'), JSON.stringify({ ...LOCATION, futureField: 42 }));
    const index = createRunIndex(docs);

    expect(await index.lookup('r-1')).toEqual(LOCATION);
  });
});

import { mkdtemp, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createLocalEventStore } from '@/store/local/event-store';
import type { StoredRecord } from '@/store/types';
import { StoreError } from '@/store/types';

/** 测试用的记录载荷：store 不认识它，只当作一坨可 JSON 化的数据。 */
interface Note {
  readonly kind: string;
  readonly text: string;
}

const note = (text: string): Note => ({ kind: 'note', text });

async function collect<T>(records: AsyncIterable<StoredRecord<T>>): Promise<StoredRecord<T>[]> {
  const out: StoredRecord<T>[] = [];
  for await (const record of records) {
    out.push(record);
  }
  return out;
}

let root = '';

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'topos-event-store-'));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('store/local/event-store 序号与读取', () => {
  it('append 返回的序号区间连续，并与此前最大序号衔接', async () => {
    const store = createLocalEventStore<Note>({ root });

    const first = await store.append('s1', [note('a'), note('b'), note('c')]);
    const second = await store.append('s1', [note('d'), note('e')]);

    expect(first).toEqual({ from: 1, to: 3 });
    expect(second).toEqual({ from: 4, to: 5 });
    expect(await store.lastSeq('s1')).toBe(5);
  });

  it('read 从头读回全部记录，顺序与写入顺序一致', async () => {
    const store = createLocalEventStore<Note>({ root });
    await store.append('s1', [note('a'), note('b')]);
    await store.append('s1', [note('c')]);

    const records = await collect(store.read('s1'));

    expect(records).toEqual([
      { seq: 1, value: note('a') },
      { seq: 2, value: note('b') },
      { seq: 3, value: note('c') },
    ]);
  });

  it('read(fromSeq) 只吐该位置之后的记录', async () => {
    const store = createLocalEventStore<Note>({ root });
    await store.append('s1', [note('a'), note('b'), note('c'), note('d')]);

    const records = await collect(store.read('s1', 2));

    expect(records.map((record) => record.seq)).toEqual([3, 4]);
    expect(records.map((record) => record.value.text)).toEqual(['c', 'd']);
  });

  it('fromSeq 已追平末尾时返回空集合', async () => {
    const store = createLocalEventStore<Note>({ root });
    await store.append('s1', [note('a')]);

    expect(await collect(store.read('s1', 1))).toEqual([]);
    expect(await collect(store.read('s1', 99))).toEqual([]);
  });

  it('不同流互不干扰，各自从 1 开始发号', async () => {
    const store = createLocalEventStore<Note>({ root });

    await store.append('s1', [note('a'), note('b')]);
    const other = await store.append('s2', [note('x')]);

    expect(other).toEqual({ from: 1, to: 1 });
    expect((await collect(store.read('s2'))).map((r) => r.value.text)).toEqual(['x']);
    expect(await store.lastSeq('s1')).toBe(2);
  });

  it('空流的读取、分片清单与 lastSeq 都是良定义的空值', async () => {
    const store = createLocalEventStore<Note>({ root });

    expect(await collect(store.read('nope'))).toEqual([]);
    expect(await store.segments('nope')).toEqual([]);
    expect(await store.lastSeq('nope')).toBe(0);
  });

  it('空 append 不写入任何记录，返回的区间为空且不新建分片', async () => {
    const store = createLocalEventStore<Note>({ root });
    await store.append('s1', [note('a')]);

    const empty = await store.append('s1', []);

    expect(empty).toEqual({ from: 2, to: 1 });
    expect(await store.segments('s1')).toHaveLength(1);
    expect(await store.lastSeq('s1')).toBe(1);
  });

  it('重新打开同一根目录的 store 能接着已有序号继续追加（真 append 落盘）', async () => {
    const first = createLocalEventStore<Note>({ root });
    await first.append('s1', [note('a'), note('b')]);

    const reopened = createLocalEventStore<Note>({ root });
    const appended = await reopened.append('s1', [note('c')]);

    expect(appended).toEqual({ from: 3, to: 3 });
    expect((await collect(reopened.read('s1'))).map((r) => r.value.text)).toEqual(['a', 'b', 'c']);
  });

  it.skipIf(process.platform === 'win32')('事件分片以私有目录和 0600 文件创建', async () => {
    const store = createLocalEventStore<Note>({ root });

    await store.append('s1', [note('含原始审批入参')]);

    expect(((await stat(path.join(root, 's1'))).mode & 0o777).toString(8)).toBe('700');
    expect(
      ((await stat(path.join(root, 's1', 'events-00000.jsonl'))).mode & 0o777).toString(8),
    ).toBe('600');
  });

  it('并发 append 不会抢到同一段序号', async () => {
    const store = createLocalEventStore<Note>({ root });

    const results = await Promise.all([
      store.append('s1', [note('a'), note('b')]),
      store.append('s1', [note('c')]),
      store.append('s1', [note('d'), note('e')]),
    ]);

    const ranges = [...results].sort((left, right) => left.from - right.from);
    expect(ranges).toEqual([
      { from: 1, to: 2 },
      { from: 3, to: 3 },
      { from: 4, to: 5 },
    ]);
    expect((await collect(store.read('s1'))).map((r) => r.seq)).toEqual([1, 2, 3, 4, 5]);
  });

  it('不可 JSON 序列化的记录被拒绝，且不留下半截数据', async () => {
    const store = createLocalEventStore<unknown>({ root });
    await store.append('s1', [note('a')]);

    await expect(store.append('s1', [undefined])).rejects.toBeInstanceOf(StoreError);
    expect(await store.lastSeq('s1')).toBe(1);
  });

  it('非正的分片阈值在建店时就被拒绝，而不是退化成每条一片', () => {
    expect(() => createLocalEventStore<Note>({ root, maxSegmentRecords: 0 })).toThrow(StoreError);
    expect(() => createLocalEventStore<Note>({ root, maxSegmentBytes: -1 })).toThrow(StoreError);
  });

  it('流 id 含路径分隔符或 .. 时被拒绝，防止写到根目录之外', async () => {
    const store = createLocalEventStore<Note>({ root });

    await expect(store.append('../escape', [note('a')])).rejects.toBeInstanceOf(StoreError);
    await expect(store.append('a/b', [note('a')])).rejects.toBeInstanceOf(StoreError);
    await expect(store.lastSeq('')).rejects.toBeInstanceOf(StoreError);
  });
});

describe('store/local/event-store 分片滚动', () => {
  it('缺省阈值无限，全部记录留在同一片里', async () => {
    const store = createLocalEventStore<Note>({ root });
    await store.append('s1', [note('a'), note('b'), note('c')]);

    const segments = await store.segments('s1');

    expect(segments.map((segment) => [segment.index, segment.fromSeq, segment.toSeq])).toEqual([
      [0, 1, 3],
    ]);
  });

  it('按记录数写满后新开一片，清单列出全部分片且区间首尾相接', async () => {
    const store = createLocalEventStore<Note>({ root, maxSegmentRecords: 2 });
    for (const text of ['a', 'b', 'c', 'd', 'e']) {
      await store.append('s1', [note(text)]);
    }

    const segments = await store.segments('s1');

    expect(segments.map((segment) => [segment.fromSeq, segment.toSeq])).toEqual([
      [1, 2],
      [3, 4],
      [5, 5],
    ]);
    expect(segments.map((segment) => segment.count)).toEqual([2, 2, 1]);
    expect(segments.every((segment) => segment.bytes > 0)).toBe(true);
    expect(new Set(segments.map((segment) => segment.id)).size).toBe(3);
  });

  it('单次 append 跨越阈值时照样滚动，返回的序号区间仍然连续', async () => {
    const store = createLocalEventStore<Note>({ root, maxSegmentRecords: 2 });

    const appended = await store.append('s1', ['a', 'b', 'c', 'd', 'e'].map(note));

    expect(appended).toEqual({ from: 1, to: 5 });
    expect((await store.segments('s1')).map((segment) => segment.count)).toEqual([2, 2, 1]);
  });

  it('跨分片读取连续无缺口、无重复', async () => {
    const store = createLocalEventStore<Note>({ root, maxSegmentRecords: 3 });
    for (let index = 0; index < 10; index += 1) {
      await store.append('s1', [note(`t${index}`)]);
    }

    const all = await collect(store.read('s1'));

    expect(all.map((record) => record.seq)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(all.map((record) => record.value.text)).toEqual(
      Array.from({ length: 10 }, (_, index) => `t${index}`),
    );
  });

  it('fromSeq 落在中间分片时，只跳过其前的记录而不跳过整片之后的内容', async () => {
    const store = createLocalEventStore<Note>({ root, maxSegmentRecords: 3 });
    await store.append('s1', ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map(note));

    const tail = await collect(store.read('s1', 4));

    expect(tail.map((record) => record.seq)).toEqual([5, 6, 7]);
    expect(tail.map((record) => record.value.text)).toEqual(['e', 'f', 'g']);
  });

  it('按字节阈值滚动，且单条超阈的记录独占一片而不被切开', async () => {
    const store = createLocalEventStore<Note>({ root, maxSegmentBytes: 64 });

    await store.append('s1', [note('a'), note('b')]);
    await store.append('s1', [note('x'.repeat(200))]);
    await store.append('s1', [note('c')]);

    const segments = await store.segments('s1');
    expect(segments.length).toBeGreaterThan(1);
    expect(segments.map((segment) => segment.count).reduce((sum, n) => sum + n, 0)).toBe(4);
    const big = segments.find((segment) => segment.bytes > 64);
    expect(big?.count).toBe(1);
    expect((await collect(store.read('s1'))).map((record) => record.seq)).toEqual([1, 2, 3, 4]);
  });

  it('分片滚动后重新打开 store，序号从最后一片续上而非覆盖', async () => {
    const first = createLocalEventStore<Note>({ root, maxSegmentRecords: 2 });
    await first.append('s1', ['a', 'b', 'c'].map(note));

    const reopened = createLocalEventStore<Note>({ root, maxSegmentRecords: 2 });
    const appended = await reopened.append('s1', [note('d')]);

    expect(appended).toEqual({ from: 4, to: 4 });
    expect((await collect(reopened.read('s1'))).map((r) => r.value.text)).toEqual([
      'a',
      'b',
      'c',
      'd',
    ]);
    expect((await reopened.segments('s1')).map((segment) => segment.count)).toEqual([2, 2]);
  });

  it('分片 id 的字典序与写入顺序一致（对象存储按前缀 list 时才不会乱序）', async () => {
    const store = createLocalEventStore<Note>({ root, maxSegmentRecords: 1 });
    await store.append(
      's1',
      Array.from({ length: 12 }, (_, index) => note(`t${index}`)),
    );

    const segments = await store.segments('s1');
    const ids = segments.map((segment) => segment.id);

    expect(segments.map((segment) => segment.index)).toEqual(
      Array.from({ length: 12 }, (_, index) => index),
    );
    expect([...ids].sort()).toEqual(ids);
    expect(await readdir(path.join(root, 's1'))).toHaveLength(12);
  });
});

describe('store/local/event-store 删除整条流', () => {
  it('drop 之后目录不在，再读是空流', async () => {
    const store = createLocalEventStore<Note>({ root });
    await store.append('s1', [note('a')]);
    await store.drop?.('s1');

    expect((await readdir(root)).filter((name) => name !== '.topos-doc-locks')).toEqual([]);
    expect(await collect(store.read('s1'))).toEqual([]);
    expect(await store.lastSeq('s1')).toBe(0);
  });

  it('drop 对本就不存在的流幂等', async () => {
    const store = createLocalEventStore<Note>({ root });
    // **不用可选链**：`drop?.()` 让这条对"drop 根本没实现"完全免疫。
    expect(store.drop).toBeTypeOf('function');
    await store.drop?.('never-existed');
    expect((await readdir(root)).filter((name) => name !== '.topos-doc-locks')).toEqual([]);
  });
});

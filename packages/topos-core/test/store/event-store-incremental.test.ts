import {
  appendFile,
  mkdtemp,
  rm,
  stat,
  truncate,
  writeFile,
  rename,
  readFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createLocalEventStore } from '@/store/local/event-store';
import type { StoredRecord } from '@/store/types';

const io = vi.hoisted(() => ({ bytes: 0 }));
const race = vi.hoisted(() => ({ afterStat: undefined as (() => Promise<void>) | undefined }));
vi.mock('node:fs/promises', async (original) => {
  const actual = await original<typeof import('node:fs/promises')>();
  return {
    ...actual,
    stat: async (...args: Parameters<typeof actual.stat>) => {
      const result = await actual.stat(...args);
      const action = race.afterStat;
      race.afterStat = undefined;
      await action?.();
      return result;
    },
  };
});
vi.mock('node:fs', async (original) => {
  const actual = await original<typeof import('node:fs')>();
  return {
    ...actual,
    createReadStream: (...args: Parameters<typeof actual.createReadStream>) => {
      const stream = actual.createReadStream(...args);
      stream.on('data', (chunk) => {
        io.bytes += Buffer.byteLength(chunk);
      });
      return stream;
    },
  };
});

const roots: string[] = [];
afterEach(async () => {
  race.afterStat = undefined;
  for (const root of roots.splice(0)) {
    await rm(root, { recursive: true, force: true });
  }
});
async function directory() {
  const root = await mkdtemp(path.join(tmpdir(), 'topos-incremental-'));
  roots.push(root);
  return root;
}
async function collect<T>(items: AsyncIterable<StoredRecord<T>>) {
  const result: StoredRecord<T>[] = [];
  for await (const item of items) {
    result.push(item);
  }
  return result;
}

describe('日志增量读取的实际字节成本', () => {
  it('观察过的残尾滚动成非末片后不能因缓存戳相同而跳过损坏', async () => {
    const root = await directory();
    const writer = createLocalEventStore<string>({ root });
    await writer.append('session', ['允许']);
    await appendFile(path.join(root, 'session', 'events-00000.jsonl'), '{"seq":2,');
    const reader = createLocalEventStore<string>({ root });
    await collect(reader.read('session'));
    await writeFile(path.join(root, 'session', 'events-00001.jsonl'), '{"seq":2,"value":"撤销"}\n');
    await expect(collect(reader.read('session', 1))).rejects.toMatchObject({
      code: 'CORRUPT_SEGMENT',
    });
    await expect(reader.lastSeq('session')).rejects.toMatchObject({ code: 'CORRUPT_SEGMENT' });
    await expect(reader.append('session', ['续写'])).rejects.toMatchObject({
      code: 'CORRUPT_SEGMENT',
    });
  });
  it('冷读取和查询不修改残尾，另一写者补完后仍能继续读取', async () => {
    const root = await directory();
    const writer = createLocalEventStore<string>({ root });
    await writer.append('session', ['允许']);
    const file = path.join(root, 'session', 'events-00000.jsonl');
    await appendFile(file, '{"seq":2,"value":');
    const before = await readFile(file);
    const reader = createLocalEventStore<string>({ root });
    expect(await collect(reader.read('session'))).toEqual([{ seq: 1, value: '允许' }]);
    expect(await reader.lastSeq('session')).toBe(1);
    expect((await reader.segments('session'))[0]?.count).toBe(1);
    expect(await readFile(file)).toEqual(before);
    await appendFile(file, '"撤销"}\n');
    expect(await collect(reader.read('session', 1))).toEqual([{ seq: 2, value: '撤销' }]);
  });

  it('冷读后仅追加者清理残尾并续号', async () => {
    const root = await directory();
    const writer = createLocalEventStore<string>({ root });
    await writer.append('session', ['允许']);
    const file = path.join(root, 'session', 'events-00000.jsonl');
    await appendFile(file, '{"seq":2,');
    const reopened = createLocalEventStore<string>({ root });
    await collect(reopened.read('session'));
    expect(await reopened.append('session', ['撤销'])).toEqual({ from: 2, to: 2 });
    expect((await collect(reopened.read('session'))).map((record) => record.value)).toEqual([
      '允许',
      '撤销',
    ]);
  });

  it('冷读见过残尾之后仍校验已观察的历史前缀', async () => {
    const root = await directory();
    const writer = createLocalEventStore<string>({ root });
    await writer.append('session', ['允许']);
    const file = path.join(root, 'session', 'events-00000.jsonl');
    await appendFile(file, '{"seq":2,');
    const reader = createLocalEventStore<string>({ root });
    await collect(reader.read('session'));
    await writeFile(file, '{"seq":1,"value":"拒绝"}\n{"seq":2,"value":"补完"}\n');
    await expect(collect(reader.read('session', 1))).rejects.toMatchObject({
      code: 'CORRUPT_SEGMENT',
    });
  });

  it('旧前缀原地改写再增长不能继续复用旧授权', async () => {
    const root = await directory();
    const store = createLocalEventStore<string>({ root });
    await store.append('session', ['允许']);
    await collect(store.read('session'));
    await writeFile(
      path.join(root, 'session', 'events-00000.jsonl'),
      '{"seq":1,"value":"拒绝"}\n{"seq":2,"value":"新增"}\n',
    );
    await expect(collect(store.read('session', 1))).rejects.toMatchObject({
      code: 'CORRUPT_SEGMENT',
    });
  });

  it('扫描期间截断文件不能缓存旧统计和新文件戳', async () => {
    const root = await directory();
    const store = createLocalEventStore<string>({ root });
    await store.append('session', ['允许']);
    await collect(store.read('session'));
    const file = path.join(root, 'session', 'events-00000.jsonl');
    await store.append('session', ['撤销']);
    race.afterStat = () => truncate(file, 0);
    await expect(collect(store.read('session', 1))).rejects.toMatchObject({
      code: 'CORRUPT_SEGMENT',
    });
    await expect(store.lastSeq('session')).rejects.toMatchObject({ code: 'CORRUPT_SEGMENT' });
  });

  it('冷扫描的旧大小不能截掉另一写者刚补完的撤销', async () => {
    const root = await directory();
    const writer = createLocalEventStore<string>({ root });
    await writer.append('session', ['允许']);
    const file = path.join(root, 'session', 'events-00000.jsonl');
    await appendFile(file, '{"seq":2,"value":');
    const reader = createLocalEventStore<string>({ root });
    race.afterStat = () => appendFile(file, '"撤销"}\n');
    await expect(collect(reader.read('session'))).rejects.toMatchObject({
      code: 'CORRUPT_SEGMENT',
    });
    expect((await collect(reader.read('session'))).map((record) => record.value)).toEqual([
      '允许',
      '撤销',
    ]);
  });

  it('五千事件后追加一条，读取尾部不重新读取历史正文', async () => {
    const root = await directory();
    const store = createLocalEventStore<string>({ root });
    await store.append(
      'session',
      Array.from({ length: 5000 }, () => '会话历史'.repeat(256)),
    );
    expect(await collect(store.read('session'))).toHaveLength(5000);
    const bytes = (await stat(path.join(root, 'session', 'events-00000.jsonl'))).size;
    await store.append('session', ['新增授权']);
    io.bytes = 0;
    expect(await collect(store.read('session', 5000))).toEqual([{ seq: 5001, value: '新增授权' }]);
    expect(io.bytes).toBeLessThan(bytes / 20);
    io.bytes = 0;
    expect(await collect(store.read('session', 5001))).toEqual([]);
    expect(io.bytes).toBe(0);
  });

  it('已打开读者看见另一实例追加及新分片，交替写入仍从真实末序号继续', async () => {
    const root = await directory();
    const first = createLocalEventStore<string>({ root, maxSegmentRecords: 2 });
    expect(await collect(first.read('session'))).toEqual([]);
    const second = createLocalEventStore<string>({ root, maxSegmentRecords: 2 });
    await second.append('session', ['允许']);
    expect(await collect(first.read('session'))).toEqual([{ seq: 1, value: '允许' }]);
    await second.append('session', ['撤销', '新规则']);
    expect((await collect(first.read('session', 1))).map((record) => record.value)).toEqual([
      '撤销',
      '新规则',
    ]);
    expect(await first.append('session', ['另一写者已完成后继续'])).toEqual({ from: 4, to: 4 });
    expect(await second.lastSeq('session')).toBe(4);
    expect((await second.segments('session')).map((segment) => segment.count)).toEqual([2, 2]);
  });

  it.each(['truncate', 'replace'] as const)(
    '已经读过的文件发生 %s 后拒绝沿用旧索引',
    async (change) => {
      const root = await directory();
      const store = createLocalEventStore<string>({ root });
      await store.append('session', ['允许']);
      await collect(store.read('session'));
      const file = path.join(root, 'session', 'events-00000.jsonl');
      if (change === 'truncate') {
        await truncate(file, 0);
      } else {
        const replacement = path.join(root, 'replacement');
        await writeFile(replacement, '{"seq":1,"value":"拒绝"}\n');
        await rename(replacement, file);
      }
      await expect(collect(store.read('session', 1))).rejects.toMatchObject({
        code: 'CORRUPT_SEGMENT',
      });
    },
  );

  it('实时读到残缺追加时不截掉其他写者的字节，写者补完后继续', async () => {
    const root = await directory();
    const store = createLocalEventStore<string>({ root });
    await store.append('session', ['允许']);
    await collect(store.read('session'));
    const file = path.join(root, 'session', 'events-00000.jsonl');
    await appendFile(file, '{"seq":2,"value":');
    const size = (await stat(file)).size;
    await expect(collect(store.read('session', 1))).rejects.toMatchObject({
      code: 'CORRUPT_SEGMENT',
    });
    expect((await stat(file)).size).toBe(size);
    await appendFile(file, '"撤销"}\n');
    expect(await collect(store.read('session', 1))).toEqual([{ seq: 2, value: '撤销' }]);
  });
});

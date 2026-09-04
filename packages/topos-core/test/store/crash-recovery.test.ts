/**
 * 崩溃恢复的两种情形（`topos-core-foundation` design §8）。
 *
 * 设计只给了存储层一条豁免，且边界极窄：
 *
 *  - **末片的最后一行**残缺 → 当作正常截断丢弃，从该点续写；
 *  - **其余任何位置**的损坏 → 显式报错，不得静默跳过。
 *
 * 两者必须同时成立才有意义。只做前者，一处中间损坏会被当成"读完了"，
 * 一次数据事故从此变成一场对着并不存在的 bug 的搜捕；只做后者（本文件之前的实现），
 * 一次被打断的写入就让整条流永久读不出来——前面完好的记录一条都拿不回来。
 *
 * 判据是**末行有没有换行符**：进程被杀时唯一可能被撕裂的位置就是最后一次写入的末尾，
 * 而每条记录都以 `\n` 收尾，因此"没有换行符收尾的最后一行"正是撕裂的形态。
 * 一条以换行符正常收尾却解不出来的行，不是撕裂，是损坏。
 */
import {
  appendFileSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createLocalEventStore } from '@/store/local/event-store';
import type { EventStore, StoredRecord } from '@/store/types';
import { StoreError } from '@/store/types';

interface Note {
  readonly text: string;
}

const STREAM = 'sess-1';

let root = '';

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'topos-crash-'));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

const segmentFile = (index = 0): string =>
  path.join(root, STREAM, `events-${String(index).padStart(5, '0')}.jsonl`);

async function collect(store: EventStore<Note>): Promise<StoredRecord<Note>[]> {
  const out: StoredRecord<Note>[] = [];
  for await (const record of store.read(STREAM)) {
    out.push(record);
  }
  return out;
}

/** 写入若干条记录后关掉这个实例——重开一个才谈得上"崩溃后重新打开"。 */
async function seed(
  count: number,
  options: Parameters<typeof createLocalEventStore>[0] = { root },
) {
  const store = createLocalEventStore<Note>(options);
  await store.append(
    STREAM,
    Array.from({ length: count }, (_, index) => ({ text: `第 ${index + 1} 条` })),
  );
}

/** 模拟进程在写第 n+1 条的中途被杀：追加一段**没有换行符收尾**的残缺 JSON。 */
function tearTail(index = 0): void {
  appendFileSync(segmentFile(index), '{"seq":9,"value":{"tex');
}

async function readError(store: EventStore<Note>): Promise<unknown> {
  return collect(store).then(
    () => undefined,
    (error: unknown) => error,
  );
}

describe('末片最后一行被撕裂 · 当作正常截断', () => {
  it('前面完好的记录一条不少地读得出来', async () => {
    await seed(3);
    tearTail();

    const records = await collect(createLocalEventStore<Note>({ root }));

    expect(records.map((record) => record.seq)).toEqual([1, 2, 3]);
    expect(records.map((record) => record.value.text)).toEqual(['第 1 条', '第 2 条', '第 3 条']);
  });

  it('续写从该点继续：新记录接在残缺行原来的位置上，序号不留空洞', async () => {
    await seed(2);
    tearTail();

    const store = createLocalEventStore<Note>({ root });
    const appended = await store.append(STREAM, [{ text: '第 3 条' }]);

    expect(appended).toEqual({ from: 3, to: 3 });
    expect((await collect(store)).map((record) => record.seq)).toEqual([1, 2, 3]);
  });

  it('残缺的那半截字节被丢掉，而不是留在盘上等着把下一条记录顶成中间损坏', async () => {
    await seed(2);
    const intact = readFileSync(segmentFile(), 'utf8');
    tearTail();

    const store = createLocalEventStore<Note>({ root });
    await store.append(STREAM, [{ text: '第 3 条' }]);

    const onDisk = readFileSync(segmentFile(), 'utf8');
    expect(onDisk.startsWith(intact)).toBe(true);
    expect(onDisk.includes('{"seq":9,"value":{"tex\n')).toBe(false);
    // 再开一个实例读一遍：真的续写成了三条完整记录，而不是"这个进程内看着对"。
    expect((await collect(createLocalEventStore<Note>({ root }))).map((r) => r.seq)).toEqual([
      1, 2, 3,
    ]);
  });

  it('分片清单报告的字节数与截断后的盘上事实一致', async () => {
    await seed(2);
    tearTail();

    const [info] = await createLocalEventStore<Note>({ root }).segments(STREAM);

    expect(info?.count).toBe(2);
    expect(info?.bytes).toBe(statSync(segmentFile()).size);
  });

  it('唯一一条记录就被撕裂时，流退回空流而不是报错', async () => {
    const store = createLocalEventStore<Note>({ root });
    await store.append(STREAM, [{ text: '第 1 条' }]);
    writeFileSync(segmentFile(), '{"seq":1,"value":{"tex');

    const reopened = createLocalEventStore<Note>({ root });

    expect(await collect(reopened)).toEqual([]);
    expect(await reopened.append(STREAM, [{ text: '重来' }])).toEqual({ from: 1, to: 1 });
  });
});

describe('其余位置的损坏 · 照旧显式报错', () => {
  it('中间某一行损坏时报错，不把它当成"读到这里就没了"', async () => {
    await seed(3);
    const lines = readFileSync(segmentFile(), 'utf8').split('\n');
    lines[1] = '{"seq":2,"value":{"tex';
    writeFileSync(segmentFile(), lines.join('\n'));

    const error = await readError(createLocalEventStore<Note>({ root }));

    expect(error).toBeInstanceOf(StoreError);
    expect((error as StoreError).code).toBe('CORRUPT_SEGMENT');
  });

  it('末行虽然是最后一行，但以换行符正常收尾时不算撕裂——那是损坏', async () => {
    await seed(2);
    // 有换行符收尾 = 这一次写入完整地落了盘，写下去的东西本身就是坏的。
    appendFileSync(segmentFile(), '{"seq":3,"value":{"tex\n');

    const error = await readError(createLocalEventStore<Note>({ root }));

    expect(error).toBeInstanceOf(StoreError);
    expect((error as StoreError).code).toBe('CORRUPT_SEGMENT');
  });

  it('已经滚动出去的旧片末尾残缺时报错：那一片早写完了，不可能是"最后一次写入"', async () => {
    const options = { root, maxSegmentRecords: 2 };
    await seed(4, options);
    tearTail(0);

    const error = await readError(createLocalEventStore<Note>(options));

    expect(error).toBeInstanceOf(StoreError);
    expect((error as StoreError).code).toBe('CORRUPT_SEGMENT');
  });

  it('空行同样是损坏：静默跳过它等于承认流里可以有读不出来的洞', async () => {
    await seed(2);
    const lines = readFileSync(segmentFile(), 'utf8').split('\n');
    writeFileSync(segmentFile(), [lines[0], '', lines[1], ''].join('\n'));

    const error = await readError(createLocalEventStore<Note>({ root }));

    expect(error).toBeInstanceOf(StoreError);
    expect((error as StoreError).code).toBe('CORRUPT_SEGMENT');
  });

  it('末片撕裂被容忍，同一片里更早的位置损坏仍然报错——两条规则不互相赦免', async () => {
    await seed(3);
    const lines = readFileSync(segmentFile(), 'utf8').split('\n');
    lines[0] = '{"seq":1,"value":{"tex';
    writeFileSync(segmentFile(), lines.join('\n'));
    tearTail();

    const error = await readError(createLocalEventStore<Note>({ root }));

    expect(error).toBeInstanceOf(StoreError);
    expect((error as StoreError).code).toBe('CORRUPT_SEGMENT');
  });
});

/**
 * **有人拿编辑器打开过这条流。**
 *
 * 分片由本仓独占写入，从不写 BOM——但排障时"打开看一眼再保存"足以给首行加上它
 * （Windows 上记事本与 PowerShell 的 `Out-File` 都会），而那三个字节会让整条流
 * **从第一条记录起**报损坏：会话读不出来、定时任务的运行记录读不出来，
 * 现象是一次彻底的失忆，而文件里的字节其实一条不少。
 *
 * 剥在解析这一步（`decodeLine`），不碰上游按字节切行的那一层——那些位置是游标的
 * 依据。理由与范围写在 `src/store/text.ts` 上。
 */
describe('分片首行被加上 BOM', () => {
  it('照样读得出全部记录，不判为损坏', async () => {
    await seed(3);
    const raw = readFileSync(segmentFile(), 'utf8');
    writeFileSync(segmentFile(), `\uFEFF${raw}`);

    const records = await collect(createLocalEventStore<Note>({ root }));

    expect(records.map((record) => record.seq)).toEqual([1, 2, 3]);
  });
});

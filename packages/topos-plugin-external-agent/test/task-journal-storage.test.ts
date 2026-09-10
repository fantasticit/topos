import { describe, expect, it } from 'vitest';
import type { BlobStore, EventStore } from '@topos/core';
import { createTaskJournal } from '@/task-journal.js';
import type { ExternalTask, TaskEvent } from '@/task-types.js';

function memoryEvents() {
  const streams = new Map<string, TaskEvent[]>();
  const reads: { stream: string; fromSeq: number }[] = [];
  const store = {
    async append(stream: string, records: readonly TaskEvent[]) {
      const rows = streams.get(stream) ?? [];
      rows.push(...records);
      streams.set(stream, rows);
      return { from: rows.length - records.length + 1, to: rows.length };
    },
    async *read(stream: string, fromSeq = 0) {
      reads.push({ stream, fromSeq });
      for (const [index, value] of (streams.get(stream) ?? []).entries()) {
        if (index + 1 > fromSeq) {
          yield { seq: index + 1, value };
        }
      }
    },
    async segments() {
      return [];
    },
    async lastSeq(stream: string) {
      return (streams.get(stream) ?? []).length;
    },
  } as unknown as EventStore<TaskEvent>;
  return { store, reads, rows: (stream: string) => streams.get(stream) ?? [] };
}

function memoryBlobs() {
  const values = new Map<string, Uint8Array>();
  const blobs = {
    async put(bytes: Uint8Array) {
      const locator = `blob-${values.size}`;
      values.set(locator, bytes);
      return { locator, bytes: bytes.length };
    },
    async get(locator: string) {
      return values.get(locator)!;
    },
  } as unknown as BlobStore;
  return { blobs, count: () => values.size };
}

const task = { id: 'task-1' } as ExternalTask;
const snapshotOf = (revision: number, status = 'running') =>
  ({ id: 'task-1', revision, status }) as unknown as ExternalTask;

function journalFixture(mirror?: (t: ExternalTask, e: TaskEvent, o: TaskEvent) => Promise<void>) {
  const events = memoryEvents();
  const blobs = memoryBlobs();
  return { events, blobs, journal: createTaskJournal(events.store, blobs.blobs, mirror) };
}

/**
 * 任务日志是这条路上唯一的持久事实：状态快照、重放、结论正文全从这里来。
 * 大事件外置到 Blob 是它的存储细节，**读回来必须与写进去的一字不差**——
 * 差一格，界面上的状态就与真实进度对不上。
 */
describe('任务日志', () => {
  it('快照取最后一次状态，且交出的是副本，改它不会污染下一次读', async () => {
    const fixture = journalFixture();
    await fixture.journal.append(task, { kind: 'state', at: 1, data: snapshotOf(1) });
    await fixture.journal.append(task, { kind: 'state', at: 2, data: snapshotOf(2, 'completed') });

    const first = await fixture.journal.snapshot('task-1');
    (first as { status: string }).status = '被调用方改坏了';

    expect((await fixture.journal.snapshot('task-1'))?.status).toBe('completed');
    expect(first?.revision).toBe(2);
  });

  it('快照按游标增量读取，不每次从头重放整条任务日志', async () => {
    const fixture = journalFixture();
    await fixture.journal.append(task, { kind: 'state', at: 1, data: snapshotOf(1) });
    await fixture.journal.snapshot('task-1');
    await fixture.journal.append(task, { kind: 'state', at: 2, data: snapshotOf(2, 'completed') });

    expect((await fixture.journal.snapshot('task-1'))?.revision).toBe(2);
    expect(fixture.events.reads.map((read) => read.fromSeq)).toEqual([0, 1]);
  });

  it('没有状态事件、或状态属于别的任务时不给快照', async () => {
    const fixture = journalFixture();
    await fixture.journal.append(task, { kind: 'input', at: 1, text: '创建文件' });
    await fixture.journal.append(task, {
      kind: 'state',
      at: 2,
      data: { id: 'task-2', revision: 1 },
    });

    expect(await fixture.journal.snapshot('task-1')).toBe(undefined);
  });

  it('小事件原样落盘，不去占一个 Blob', async () => {
    const fixture = journalFixture();

    await fixture.journal.append(task, { kind: 'input', at: 1, text: '短指令' });

    expect(fixture.events.rows('task-1')).toEqual([{ kind: 'input', at: 1, text: '短指令' }]);
    expect(fixture.blobs.count()).toBe(0);
  });

  it('超大事件外置到 Blob，只在流里留下类型、时间与轮次', async () => {
    const fixture = journalFixture();
    const huge = { kind: 'result' as const, at: 7, instructionId: 'i-1', text: 'x'.repeat(40_000) };

    await fixture.journal.append(task, huge);

    const stored = fixture.events.rows('task-1')[0]!;
    expect(stored).toEqual({
      storageFormat: 'json-event',
      kind: 'result',
      at: 7,
      instructionId: 'i-1',
      blob: { locator: 'blob-0', bytes: expect.any(Number) },
    });
    // 外置之后正文必须还取得回来，否则结论就丢了。
    expect(await fixture.journal.read(task)).toEqual([{ seq: 1, event: huge }]);
  });

  it('没有轮次标识的超大事件不凭空补一个空轮次', async () => {
    const fixture = journalFixture();

    await fixture.journal.append(task, { kind: 'provider', at: 3, text: 'y'.repeat(40_000) });

    expect('instructionId' in fixture.events.rows('task-1')[0]!).toBe(false);
  });

  it('镜像拿到的是落盘形态与原始事件两份，转录才不会写进包装 JSON', async () => {
    const seen: { stored: TaskEvent; original: TaskEvent }[] = [];
    const fixture = journalFixture(async (_task, stored, original) => {
      seen.push({ stored, original });
    });
    const huge = { kind: 'result' as const, at: 7, text: 'z'.repeat(40_000) };

    await fixture.journal.append(task, huge);

    expect(seen[0]?.original).toEqual(huge);
    expect(seen[0]?.stored.storageFormat).toBe('json-event');
  });

  it('全量读取按序还原每一条，外置的与内联的混在一起也一样', async () => {
    const fixture = journalFixture();
    const inline = { kind: 'input' as const, at: 1, text: '短指令' };
    const huge = { kind: 'provider' as const, at: 2, text: 'w'.repeat(40_000) };
    await fixture.journal.append(task, inline);
    await fixture.journal.append(task, huge);

    expect(await fixture.journal.readAll!(task)).toEqual([
      { seq: 1, event: inline },
      { seq: 2, event: huge },
    ]);
  });

  it('增量读取从给定序号之后开始，并在 500 条处收住', async () => {
    const fixture = journalFixture();
    for (let index = 0; index < 520; index += 1) {
      await fixture.journal.append(task, { kind: 'provider', at: index, text: String(index) });
    }

    const tail = await fixture.journal.read(task, 3);
    expect(tail[0]).toEqual({ seq: 4, event: { kind: 'provider', at: 3, text: '3' } });
    // 不收住的话，一条跑了几万帧的任务会把整条日志一次性塞给调用方。
    expect(tail).toHaveLength(500);
    expect(await fixture.journal.read(task)).toHaveLength(500);
  });

  it('结论正文经 Blob 往返后一字不差', async () => {
    const fixture = journalFixture();

    const ref = await fixture.journal.result('外部执行结果：\n第一行\n第二行');

    expect(await fixture.journal.text(ref)).toBe('外部执行结果：\n第一行\n第二行');
  });
});

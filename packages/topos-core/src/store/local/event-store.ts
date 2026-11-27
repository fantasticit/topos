/**
 * `EventStore` 的本地盘实现。
 *
 * 一个流一个目录，目录里是若干 jsonl 分片。本地文件系统支持真 append，因此
 * 分片阈值缺省为**无限**——退化成"一个流一个文件"的真追加，不为将来的对象存储
 * 付任何当下的代价。把阈值调小即可得到与对象存储实现一致的滚动行为，
 * 两者共用同一套读取路径，这也是分片语义能被测出来的原因。
 *
 * 本目录是全包唯一允许直接使用文件系统的地方（design.md D4），
 * 由 ESLint 与 test/store/persistence-boundary.test.ts 双重把守。
 */
import { mkdir, rm } from 'node:fs/promises';
import path from 'node:path';

import type {
  AppendResult,
  EventStore,
  SegmentInfo,
  StoredRecord,
  StreamId,
  BoundedReadOptions,
} from '../types.js';
import { StoreError } from '../types.js';

import { PRIVATE_DIRECTORY_MODE } from './atomic-write.js';
import {
  runEventStreamExclusive,
  runEventStreamPublicationExclusive,
} from './event-stream-exclusive.js';
import { createEventStreamIndex, readIndexedStream } from './event-stream-index.js';
import type { SegmentStats } from './segment-file.js';
import { encodeLine, segmentId } from './segment-file.js';

export interface LocalEventStoreOptions {
  /** 各流目录的父目录，例如 `<workspace>/sessions`。 */
  readonly root: string;
  /** 仅允许接受保守重放的指定流冷恢复重号；序号只增不减，旧游标可能重新看到记录。 */
  readonly recoverDuplicateSequences?: readonly StreamId[];
  /** 单片字节上限，超出则滚动新片。缺省无限（本地真 append）。 */
  readonly maxSegmentBytes?: number;
  /** 单片记录数上限，缺省无限。 */
  readonly maxSegmentRecords?: number;
}

/**
 * 流 id 必须是单段安全名：不含路径分隔符、不以点开头。
 * store 的根目录是可信边界，流 id 常常来自上游标识，绝不能让它拼出 `..` 走到根外。
 */
const STREAM_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

interface SegmentState {
  readonly index: number;
  /** 从已验证索引复制的统计，只在当前追加批次内更新。 */
  stats: SegmentStats | undefined;
}

interface StreamState {
  readonly dir: string;
  readonly segments: SegmentState[];
  lastSeq: number;
}

/** 一次 append 里落在同一片的连续记录。跨阈值的 append 会被切成多个组。 */
interface WriteGroup {
  readonly index: number;
  readonly fromSeq: number;
  /** 该组是否需要新建分片。 */
  readonly isNew: boolean;
  payload: string;
  count: number;
  bytes: number;
  toSeq: number;
}

interface StreamEntry {
  readonly index: ReturnType<typeof createEventStreamIndex>;
  /** 串行化写入：并发 append 若各自读到同一个 lastSeq，就会写出重号记录。 */
  queue: Promise<unknown>;
}

function assertStreamId(stream: StreamId): void {
  if (!STREAM_ID.test(stream)) {
    throw new StoreError(
      'INVALID_STREAM_ID',
      `流 id 非法：${JSON.stringify(stream)}；只允许字母数字与 . _ -，且不得含路径分隔符`,
    );
  }
}

function positiveOrInfinity(value: number | undefined, label: string): number {
  if (value === undefined) {
    return Number.POSITIVE_INFINITY;
  }
  if (!(value > 0)) {
    throw new StoreError('INVALID_ARGUMENT', `${label} 必须为正数，收到 ${String(value)}`);
  }
  return value;
}

/**
 * 决定每条记录落在哪一片。
 *
 * 两条边界规则：
 *  1. **记录永不跨片**——滚动只发生在两条记录之间，一条记录要么整条在这片，
 *     要么整条在下片。半条记录在文件末尾等于这一片再也读不出来。
 *  2. **单条超阈的记录独占一片**——`count > 0` 的前置条件保证空片不会因为
 *     "第一条就超阈"而无限滚动下去。阈值因此是软上限。
 */
function planGroups(
  state: StreamState,
  from: number,
  lines: readonly string[],
  limits: { readonly bytes: number; readonly records: number },
): WriteGroup[] {
  const current = state.segments[state.segments.length - 1];
  let index = current?.index ?? 0;
  let isNew = current === undefined;
  let count = current?.stats?.count ?? 0;
  let bytes = current?.stats?.bytes ?? 0;

  const groups: WriteGroup[] = [];
  let group: WriteGroup | undefined;

  lines.forEach((line, offset) => {
    const seq = from + offset;
    const size = Buffer.byteLength(line, 'utf8');
    if (count > 0 && (count + 1 > limits.records || bytes + size > limits.bytes)) {
      index += 1;
      isNew = true;
      count = 0;
      bytes = 0;
      group = undefined;
    }
    if (group === undefined) {
      group = { index, fromSeq: seq, isNew, payload: '', count: 0, bytes: 0, toSeq: seq };
      groups.push(group);
    }
    group.payload += line;
    group.count += 1;
    group.bytes += size;
    group.toSeq = seq;
    count += 1;
    bytes += size;
  });
  return groups;
}

function applyGroup(state: StreamState, group: WriteGroup): void {
  if (group.isNew) {
    state.segments.push({
      index: group.index,
      stats: { fromSeq: group.fromSeq, toSeq: group.toSeq, count: group.count, bytes: group.bytes },
    });
  } else {
    const current = state.segments[state.segments.length - 1];
    const stats = current?.stats;
    if (current !== undefined && stats !== undefined) {
      current.stats = {
        fromSeq: stats.count === 0 ? group.fromSeq : stats.fromSeq,
        toSeq: group.toSeq,
        count: stats.count + group.count,
        bytes: stats.bytes + group.bytes,
      };
    }
  }
  state.lastSeq = group.toSeq;
}

async function appendLocked<T>(
  entry: StreamEntry,
  records: readonly T[],
  limits: { readonly bytes: number; readonly records: number },
  expectedTail?: number,
): Promise<AppendResult> {
  const snapshot = await entry.index.snapshot(true);
  if (expectedTail !== undefined && snapshot.lastSeq !== expectedTail) {
    throw new StoreError(
      'WRITE_CONFLICT',
      `事件流尾已变更：期望 ${expectedTail}，实际 ${snapshot.lastSeq}。`,
    );
  }
  const state: StreamState = {
    ...snapshot,
    segments: snapshot.segments.map((segment) => ({
      index: segment.index,
      stats: segment.stats,
    })),
  };
  const from = state.lastSeq + 1;
  if (records.length === 0) {
    return { from, to: from - 1 };
  }
  // 先把整批序列化：序列化失败要停在写盘之前，不能写进去半批再抛。
  const lines = records.map((value, offset) => encodeLine(from + offset, value));
  await mkdir(state.dir, { recursive: true, mode: PRIVATE_DIRECTORY_MODE });

  // 逐组落盘，写成功一组才更新内存状态：中途失败时 lastSeq 停在真正写进去的位置，
  // 未写入的序号会被下一次 append 重新使用，不会留下空洞。
  for (const group of planGroups(state, from, lines, limits)) {
    await entry.index.append(group.index, group.payload);
    applyGroup(state, group);
  }
  return { from, to: state.lastSeq };
}

function enqueueAppend<T>(
  entry: StreamEntry,
  root: string,
  stream: StreamId,
  records: readonly T[],
  limits: { readonly bytes: number; readonly records: number },
  expectedTail?: number,
): Promise<AppendResult> {
  const task = entry.queue.then(() =>
    runEventStreamExclusive(root, stream, () => appendLocked(entry, records, limits, expectedTail)),
  );
  entry.queue = task.then(
    () => undefined,
    () => undefined,
  );
  return task;
}

async function* readBoundedRecords<T>(
  root: string,
  stream: StreamId,
  entry: StreamEntry,
  bounded: BoundedReadOptions,
): AsyncGenerator<StoredRecord<T>> {
  if (!Number.isSafeInteger(bounded.maxBytes) || bounded.maxBytes <= 0) {
    throw new StoreError('INVALID_ARGUMENT', '读取体量上限必须为正整数。');
  }
  bounded.signal?.throwIfAborted();
  await entry.queue;
  const state = await runEventStreamExclusive(root, stream, () =>
    entry.index.snapshot(false, bounded),
  );
  if (state.segments.some((segment) => segment.stats.bytes !== segment.stamp.size)) {
    throw new StoreError('CORRUPT_SEGMENT', '日志包含未完成的记录，无法安全收集。');
  }
  for await (const record of readIndexedStream<T>(state, 0)) {
    bounded.signal?.throwIfAborted();
    yield record;
  }
  bounded.signal?.throwIfAborted();
}

export function createLocalEventStore<T = unknown>(options: LocalEventStoreOptions): EventStore<T> {
  const limits = {
    bytes: positiveOrInfinity(options.maxSegmentBytes, 'maxSegmentBytes'),
    records: positiveOrInfinity(options.maxSegmentRecords, 'maxSegmentRecords'),
  };
  const entries = new Map<StreamId, StreamEntry>();

  const entryFor = (stream: StreamId): StreamEntry => {
    assertStreamId(stream);
    const existing = entries.get(stream);
    if (existing !== undefined) {
      return existing;
    }
    const created: StreamEntry = {
      index: createEventStreamIndex(
        path.join(options.root, stream),
        options.recoverDuplicateSequences?.includes(stream) ?? false,
      ),
      queue: Promise.resolve(),
    };
    entries.set(stream, created);
    return created;
  };

  async function* readRecords(stream: StreamId, fromSeq: number): AsyncGenerator<StoredRecord<T>> {
    const entry = entryFor(stream);
    await entry.queue;
    yield* readIndexedStream<T>(
      await runEventStreamExclusive(options.root, stream, () => entry.index.snapshot()),
      fromSeq,
    );
  }

  return {
    readBounded: (stream, bounded) =>
      readBoundedRecords<T>(options.root, stream, entryFor(stream), bounded),
    withStreamPublicationLease<R>(stream: StreamId, task: () => Promise<R>): Promise<R> {
      assertStreamId(stream);
      return runEventStreamPublicationExclusive(options.root, stream, task);
    },

    async append(stream: StreamId, records: readonly T[]): Promise<AppendResult> {
      const entry = entryFor(stream);
      return enqueueAppend(entry, options.root, stream, records, limits);
    },

    async appendIfTail(
      stream: StreamId,
      expectedTail: number,
      records: readonly T[],
    ): Promise<AppendResult> {
      const entry = entryFor(stream);
      return enqueueAppend(entry, options.root, stream, records, limits, expectedTail);
    },

    read(stream: StreamId, fromSeq = 0): AsyncIterable<StoredRecord<T>> {
      assertStreamId(stream);
      return readRecords(stream, fromSeq);
    },

    async segments(stream: StreamId): Promise<readonly SegmentInfo[]> {
      const entry = entryFor(stream);
      await entry.queue;
      const state = await runEventStreamExclusive(options.root, stream, () =>
        entry.index.snapshot(),
      );
      return state.segments.map((segment) => ({
        index: segment.index,
        id: segmentId(segment.index),
        ...segment.stats,
        bytes: segment.stamp.size,
      }));
    },

    async lastSeq(stream: StreamId): Promise<number> {
      const entry = entryFor(stream);
      await entry.queue;
      return (await runEventStreamExclusive(options.root, stream, () => entry.index.snapshot()))
        .lastSeq;
    },

    async drop(stream: StreamId): Promise<void> {
      assertStreamId(stream);
      const dir = path.join(options.root, stream);
      const entry = entries.get(stream);
      const erase = async (): Promise<void> => {
        entries.delete(stream);
        await rm(dir, { recursive: true, force: true });
      };
      if (entry === undefined) {
        await runEventStreamExclusive(options.root, stream, erase);
        return;
      }
      const lockedErase = () => runEventStreamExclusive(options.root, stream, erase);
      const task = entry.queue.then(lockedErase, lockedErase);
      entry.queue = task.then(
        () => undefined,
        () => undefined,
      );
      await task;
    },
  };
}

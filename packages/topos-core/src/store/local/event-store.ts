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
import { appendFile, mkdir, readdir, rm, truncate } from 'node:fs/promises';
import path from 'node:path';

import type { AppendResult, EventStore, SegmentInfo, StoredRecord, StreamId } from '../types.js';
import { StoreError } from '../types.js';

import { PRIVATE_DIRECTORY_MODE, PRIVATE_FILE_MODE } from './atomic-write.js';
import type { SegmentStats } from './segment-file.js';
import {
  decodeLine,
  encodeLine,
  parseSegmentIndex,
  readLineEntries,
  scanSegment,
  segmentFileName,
  segmentId,
} from './segment-file.js';

export interface LocalEventStoreOptions {
  /** 各流目录的父目录，例如 `<workspace>/sessions`。 */
  readonly root: string;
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
  /** 已滚动的旧片按需扫描后缓存（滚动后内容不再变化）；当前片始终有值。 */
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
  readonly state: Promise<StreamState>;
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

async function loadStream(dir: string): Promise<StreamState> {
  const names = await readdir(dir).catch(() => [] as string[]);
  const indexes = names
    .map((name) => parseSegmentIndex(name))
    .filter((index): index is number => index !== undefined)
    .sort((left, right) => left - right);
  const segments: SegmentState[] = indexes.map((index) => ({ index, stats: undefined }));

  // 从最后一片往前扫，直到找到有记录的一片：末片可能是"刚建好还没写"的空文件，
  // 拿它的 toSeq（0）当 lastSeq 会让下一次追加从头发号，直接覆盖历史。
  let lastSeq = 0;
  for (let cursor = segments.length - 1; cursor >= 0; cursor -= 1) {
    const segment = segments[cursor];
    if (segment === undefined) {
      continue;
    }
    // 只有**最后一片**容忍末行撕裂（design §8）。往前的每一片都早已写完，
    // 它们里面的任何损坏都不可能是"最后一次写入被打断"，必须原样报错。
    segment.stats = await repairSegment(dir, segment.index, cursor === segments.length - 1);
    if (segment.stats.count > 0) {
      lastSeq = segment.stats.toSeq;
      break;
    }
  }
  return { dir, segments, lastSeq };
}

/**
 * 扫描一片，末行撕裂时把那半截字节**从盘上截掉**。
 *
 * 只在内存里记住截断点是不够的：追加走的是 `O_APPEND`，不截断就会把下一条记录
 * 接在半截行后面，于是一次"末尾撕裂"当场变成一处"中间损坏"——而那一处按规矩要报错，
 * 整条流从此永久读不出来。截断是"从该点续写"唯一诚实的实现方式。
 */
async function repairSegment(
  dir: string,
  index: number,
  tolerateTornTail: boolean,
): Promise<SegmentStats> {
  const file = path.join(dir, segmentFileName(index));
  const scan = await scanSegment(file, { tolerateTornTail });
  if (scan.truncateTo !== undefined) {
    await truncate(file, scan.truncateTo);
  }
  return scan.stats;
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

async function statsOf(state: StreamState, segment: SegmentState): Promise<SegmentStats> {
  if (segment.stats === undefined) {
    // 走到这里的一定是旧片（末片的 stats 在 loadStream 里就有了），不容忍任何残缺。
    segment.stats = (await scanSegment(path.join(state.dir, segmentFileName(segment.index)))).stats;
  }
  return segment.stats;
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
      state: loadStream(path.join(options.root, stream)),
      queue: Promise.resolve(),
    };
    entries.set(stream, created);
    return created;
  };

  const appendLocked = async (entry: StreamEntry, records: readonly T[]): Promise<AppendResult> => {
    const state = await entry.state;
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
      await appendFile(path.join(state.dir, segmentFileName(group.index)), group.payload, {
        encoding: 'utf8',
        mode: PRIVATE_FILE_MODE,
      });
      applyGroup(state, group);
    }
    return { from, to: state.lastSeq };
  };

  async function* readRecords(stream: StreamId, fromSeq: number): AsyncGenerator<StoredRecord<T>> {
    const state = await entryFor(stream).state;
    for (const segment of [...state.segments]) {
      // 已知整片都在读取点之前就跳过；stats 未加载的旧片照常逐行过滤。
      if (segment.stats !== undefined && segment.stats.toSeq <= fromSeq) {
        continue;
      }
      const file = path.join(state.dir, segmentFileName(segment.index));
      // 这里**不再容忍任何残缺**：末片的撕裂在 loadStream 里已经被截掉了，
      // 读到这一步还解不出来的行，只可能是别处的损坏。
      for await (const entry of readLineEntries(file)) {
        const record = decodeLine(entry.text, file);
        if (record.seq > fromSeq) {
          yield { seq: record.seq, value: record.value as T };
        }
      }
    }
  }

  return {
    async append(stream: StreamId, records: readonly T[]): Promise<AppendResult> {
      const entry = entryFor(stream);
      const task = entry.queue.then(() => appendLocked(entry, records));
      // 队列只用来排队，不传播失败：一次写失败不该让后续 append 全部连坐。
      entry.queue = task.then(
        () => undefined,
        () => undefined,
      );
      return task;
    },

    read(stream: StreamId, fromSeq = 0): AsyncIterable<StoredRecord<T>> {
      assertStreamId(stream);
      return readRecords(stream, fromSeq);
    },

    async segments(stream: StreamId): Promise<readonly SegmentInfo[]> {
      const state = await entryFor(stream).state;
      const infos: SegmentInfo[] = [];
      for (const segment of state.segments) {
        const stats = await statsOf(state, segment);
        infos.push({ index: segment.index, id: segmentId(segment.index), ...stats });
      }
      return infos;
    },

    async lastSeq(stream: StreamId): Promise<number> {
      return (await entryFor(stream).state).lastSeq;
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
        await erase();
        return;
      }
      const task = entry.queue.then(erase, erase);
      entry.queue = task.then(
        () => undefined,
        () => undefined,
      );
      await task;
    },
  };
}

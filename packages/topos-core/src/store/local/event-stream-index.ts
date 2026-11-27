/** 日志派生的稀疏字节索引；不保存载荷，冷启动重建，不改变只追加的事实格式。 */
import { appendFile, readdir, stat, truncate } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { createHash, type Hash } from 'node:crypto';
import path from 'node:path';
import { StoreError, type StoredRecord, type BoundedReadOptions } from '../types.js';
import { PRIVATE_FILE_MODE } from './atomic-write.js';
import {
  decodeLine,
  parseSegmentIndex,
  readLineEntries,
  segmentFileName,
  type SegmentStats,
} from './segment-file.js';

import { recoverDuplicateSequences } from './event-sequence-recovery.js';

const STRIDE = 64;
interface Position {
  readonly seq: number;
  readonly offset: number;
}
interface Stamp {
  readonly dev: number;
  readonly ino: number;
  readonly birthtimeMs: number;
  readonly mtimeMs: number;
  readonly ctimeMs: number;
  readonly size: number;
}
export interface IndexedSegment {
  readonly index: number;
  readonly stats: SegmentStats;
  readonly stamp: Stamp;
  readonly positions: Position[];
  readonly tailStart: Position;
  readonly hash: Hash;
}
export interface IndexedStream {
  readonly dir: string;
  readonly segments: readonly IndexedSegment[];
  readonly lastSeq: number;
}

function corrupt(file: string): never {
  throw new StoreError(
    'CORRUPT_SEGMENT',
    `日志分片 ${file} 已改变或序号不连续，请重新检查会话日志。`,
  );
}
function sameFile(left: Stamp, right: Stamp): boolean {
  return left.dev === right.dev && left.ino === right.ino && left.birthtimeMs === right.birthtimeMs;
}
function unchanged(left: Stamp, right: Stamp): boolean {
  return (
    sameFile(left, right) &&
    left.size === right.size &&
    left.mtimeMs === right.mtimeMs &&
    left.ctimeMs === right.ctimeMs
  );
}

async function scan(
  file: string,
  stamp: Stamp,
  previous: IndexedSegment | undefined,
  expectedSeq: number,
  repair: 'none' | 'observe' | 'truncate',
) {
  const added: Position[] = [];
  const hash = previous?.hash.copy() ?? createHash('sha256');
  let count = previous?.stats.count ?? 0;
  let bytes = previous?.stats.bytes ?? 0;
  let toSeq = previous?.stats.toSeq ?? expectedSeq - 1;
  const tailStart = { seq: toSeq, offset: bytes };
  let tornTail = false;
  if (bytes < stamp.size) {
    for await (const entry of readLineEntries(file, { start: bytes, end: stamp.size - 1 })) {
      if (!entry.terminated) {
        if (repair === 'none') {
          corrupt(file);
        }
        tornTail = true;
        if (repair === 'observe') {
          break;
        }
        // 冷恢复也不能把扫描期间刚完成的追加当成撕裂尾删除。
        if (!unchanged(stamp, await stat(file))) {
          corrupt(file);
        }
        await truncate(file, entry.start);
        stamp = await stat(file);
        if (stamp.size !== entry.start) {
          corrupt(file);
        }
        break;
      }
      const record = decodeLine(entry.text, file);
      if (record.seq !== toSeq + 1) {
        corrupt(file);
      }
      if (count % STRIDE === 0) {
        added.push({ seq: toSeq, offset: entry.start });
      }
      count += 1;
      toSeq = record.seq;
      bytes = entry.end;
      hash.update(entry.raw);
    }
  }
  const finalStamp = await stat(file);
  if ((!tornTail && bytes !== stamp.size) || !unchanged(stamp, finalStamp)) {
    corrupt(file);
  }
  const positions = [...(previous?.positions ?? []), ...added];
  return {
    stats: { fromSeq: expectedSeq, toSeq, count, bytes },
    positions,
    tailStart,
    stamp: finalStamp,
    hash,
  };
}

async function refreshSegment(
  dir: string,
  index: number,
  previous: IndexedSegment | undefined,
  expectedSeq: number,
  repair: 'none' | 'observe' | 'truncate',
  trusted: Stamp | undefined,
  maxBytes = Infinity,
): Promise<IndexedSegment> {
  const file = path.join(dir, segmentFileName(index));
  const stamp = await stat(file);
  if (stamp.size > maxBytes) {
    throw new StoreError('READ_LIMIT_EXCEEDED', '日志超过本次允许的读取体量。');
  }
  if (previous !== undefined) {
    if (previous.stats.fromSeq !== expectedSeq) {
      corrupt(file);
    }
    if (repair === 'none' && previous.stats.bytes < previous.stamp.size) {
      corrupt(file);
    }
    const restoringTail = repair === 'truncate' && previous.stats.bytes < previous.stamp.size;
    if (unchanged(previous.stamp, stamp) && !restoringTail) {
      return previous;
    }
    // 文件替换、缩短或等长改写不再符合追加契约，不能继续沿用旧的授权投影。
    if (!sameFile(previous.stamp, stamp) || stamp.size <= previous.stats.bytes) {
      corrupt(file);
    }
    // 只有本实例已核对并完成的 append 可免读旧正文。外部增长不能证明旧前缀未改写。
    if (trusted === undefined || !unchanged(trusted, stamp)) {
      const hash = createHash('sha256');
      if (previous.stats.bytes > 0) {
        for await (const chunk of createReadStream(file, { end: previous.stats.bytes - 1 })) {
          hash.update(chunk as Buffer);
        }
      }
      if (hash.digest('hex') !== previous.hash.copy().digest('hex')) {
        corrupt(file);
      }
    }
  }
  return { index, ...(await scan(file, stamp, previous, expectedSeq, repair)) };
}

async function indexesOf(dir: string) {
  const names = await readdir(dir).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') {
      return [];
    }
    throw error;
  });
  return names
    .map(parseSegmentIndex)
    .filter((index): index is number => index !== undefined)
    .sort((left, right) => left - right);
}

/** 每次操作重新观察分片及元信息；只扫描追加字节，跨实例追加不能被内存末序号遮蔽。 */
export function createEventStreamIndex(dir: string, recoverSequences = false) {
  let cached: readonly IndexedSegment[] = [];
  let initialized = false;
  let queue: Promise<unknown> = Promise.resolve();
  const trusted = new Map<number, Stamp>();
  async function refresh(repair: boolean, bounded?: BoundedReadOptions): Promise<IndexedStream> {
    bounded?.signal?.throwIfAborted();
    const indexes = await indexesOf(dir);
    const old = new Map(cached.map((segment) => [segment.index, segment]));
    const present = new Set(indexes);
    if (cached.some((segment) => !present.has(segment.index))) {
      corrupt(dir);
    }
    const next: IndexedSegment[] = [];
    let lastSeq = 0;
    // 校验旧前缀与读取新增部分合计至多一遍，记录交付再读一遍。
    let remaining = bounded === undefined ? Infinity : Math.floor(bounded.maxBytes / 2);
    for (const [position, index] of indexes.entries()) {
      bounded?.signal?.throwIfAborted();
      const recovery = repair ? 'truncate' : 'observe';
      const previous = old.get(index);
      const observedTail = previous !== undefined && previous.stats.bytes < previous.stamp.size;
      const segment = await refreshSegment(
        dir,
        index,
        previous,
        lastSeq + 1,
        (!initialized || observedTail) && position === indexes.length - 1 ? recovery : 'none',
        trusted.get(index),
        remaining,
      );
      remaining -= segment.stamp.size;
      next.push(segment);
      lastSeq = segment.stats.toSeq;
    }
    // 冷读不修改文件；保留完整前缀的摘要，观察过残尾也不能在下一次漏掉历史改写。
    cached = next;
    trusted.clear();
    initialized = true;
    return { dir, segments: next, lastSeq };
  }
  return {
    async append(index: number, payload: string) {
      const file = path.join(dir, segmentFileName(index));
      const previous = cached.find((segment) => segment.index === index);
      const before = await stat(file).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') {
          return undefined;
        }
        throw error;
      });
      if (
        previous === undefined
          ? before !== undefined
          : before === undefined || !unchanged(previous.stamp, before)
      ) {
        corrupt(file);
      }
      await appendFile(file, payload, { encoding: 'utf8', mode: PRIVATE_FILE_MODE });
      const after = await stat(file);
      if (
        (before !== undefined && !sameFile(before, after)) ||
        after.size !== (before?.size ?? 0) + Buffer.byteLength(payload)
      ) {
        corrupt(file);
      }
      trusted.set(index, after);
    },
    snapshot(repair = false, bounded?: BoundedReadOptions) {
      const task = queue.then(async () => {
        try {
          return await refresh(repair, bounded);
        } catch (error) {
          if (
            bounded === undefined &&
            !initialized &&
            recoverSequences &&
            error instanceof StoreError &&
            error.code === 'CORRUPT_SEGMENT' &&
            (await recoverDuplicateSequences(dir))
          ) {
            return refresh(repair);
          }
          throw error;
        }
      });
      queue = task.catch(() => undefined);
      return task;
    },
  };
}

function positionFor(segment: IndexedSegment, seq: number): Position {
  let low = 0;
  let high = segment.positions.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (segment.positions[middle]!.seq <= seq) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  const sparse = segment.positions[low - 1] ?? { seq: segment.stats.fromSeq - 1, offset: 0 };
  return segment.tailStart.seq <= seq && segment.tailStart.seq > sparse.seq
    ? segment.tailStart
    : sparse;
}

export async function* readIndexedStream<T>(
  state: IndexedStream,
  fromSeq: number,
): AsyncGenerator<StoredRecord<T>> {
  for (const segment of state.segments) {
    if (segment.stats.toSeq <= fromSeq || segment.stats.count === 0) {
      continue;
    }
    const start = positionFor(segment, fromSeq);
    const file = path.join(state.dir, segmentFileName(segment.index));
    let seq = start.seq;
    for await (const entry of readLineEntries(file, {
      start: start.offset,
      end: segment.stats.bytes - 1,
    })) {
      const record = decodeLine(entry.text, file);
      if (!entry.terminated || record.seq !== seq + 1) {
        corrupt(file);
      }
      seq = record.seq;
      if (seq > fromSeq) {
        yield { seq, value: record.value as T };
      }
    }
    if (seq !== segment.stats.toSeq) {
      corrupt(file);
    }
  }
}

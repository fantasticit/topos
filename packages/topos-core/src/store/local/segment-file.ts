/**
 * 分片文件的命名与行格式（本地盘实现的私有细节）。
 *
 * 一片就是一个 jsonl 文件，一行一条记录：`{"seq":<n>,"value":<载荷>}`。
 * seq 由 store 写在信封上而不是塞进载荷——载荷是调用方的类型，存储不该往里塞字段。
 */
import { createReadStream } from 'node:fs';

import { stripBom } from '../text.js';
import { StoreError } from '../types.js';

/** 行分隔符的字节值。按字节切分而不是按字符：偏移量要能直接用于截断文件。 */
const NEWLINE = 0x0a;

const PREFIX = 'events-';
const SUFFIX = '.jsonl';

/**
 * 序号补零到 5 位，使**字典序等于写入序**——对象存储只会按前缀返回字典序清单，
 * 不补零就会出现 `events-10` 排在 `events-2` 前面。
 * 超过 99999 片后 id 变长、字典序不再成立；`segments()` 按解析出的 index 数值排序，
 * 故内部读取始终正确，受影响的只有外部按前缀 list 的顺序。
 */
const INDEX_WIDTH = 5;

export interface SegmentStats {
  readonly fromSeq: number;
  readonly toSeq: number;
  readonly count: number;
  readonly bytes: number;
}

export function segmentId(index: number): string {
  return `${PREFIX}${String(index).padStart(INDEX_WIDTH, '0')}`;
}

export function segmentFileName(index: number): string {
  return `${segmentId(index)}${SUFFIX}`;
}

/** 不是分片文件则返回 `undefined`（目录里出现别的文件不该让整个流读不出来）。 */
export function parseSegmentIndex(fileName: string): number | undefined {
  if (!fileName.startsWith(PREFIX) || !fileName.endsWith(SUFFIX)) {
    return undefined;
  }
  const digits = fileName.slice(PREFIX.length, fileName.length - SUFFIX.length);
  if (!/^\d+$/.test(digits)) {
    return undefined;
  }
  return Number.parseInt(digits, 10);
}

/**
 * 序列化一条记录。
 *
 * `JSON.stringify` 对 `undefined` / 函数 / Symbol 返回 `undefined`（而非抛错），
 * 直接拼进信封会写出一条没有 `value` 的残行；这里显式拒绝，让错误停在写盘之前。
 * 换行符不必担心：JSON 字符串里的换行一律被转义，一条记录永远只占一行。
 */
export function encodeLine(seq: number, value: unknown): string {
  let payload: string | undefined;
  try {
    payload = JSON.stringify(value);
  } catch (cause) {
    throw new StoreError('NOT_SERIALIZABLE', `第 ${seq} 条记录无法 JSON 序列化`, { cause });
  }
  if (payload === undefined) {
    throw new StoreError('NOT_SERIALIZABLE', `第 ${seq} 条记录序列化结果为空（undefined）`);
  }
  return `{"seq":${seq},"value":${payload}}\n`;
}

export function decodeLine(line: string, file: string): { seq: number; value: unknown } {
  let parsed: unknown;
  try {
    // 分片由本仓独占写入（从不写 BOM），但**手工看过一眼再保存**足以给首行加上它，
    // 而那会让整条流从第一条记录起就报损坏。剥在解析这一步，不碰上游的字节位置
    // ——那些位置是游标的依据（`../text.ts`）。
    parsed = JSON.parse(stripBom(line));
  } catch (cause) {
    throw new StoreError('CORRUPT_SEGMENT', `分片 ${file} 中出现无法解析的行`, { cause });
  }
  if (typeof parsed !== 'object' || parsed === null || !('seq' in parsed)) {
    throw new StoreError('CORRUPT_SEGMENT', `分片 ${file} 中出现缺少 seq 的记录`);
  }
  const record = parsed as { seq: unknown; value?: unknown };
  if (typeof record.seq !== 'number' || !Number.isInteger(record.seq)) {
    throw new StoreError('CORRUPT_SEGMENT', `分片 ${file} 中出现非整数 seq`);
  }
  return { seq: record.seq, value: record.value };
}

/**
 * 一行连同它在文件里的字节位置。
 *
 * `terminated` 是**崩溃恢复的全部判据**：每条记录都以 `\n` 收尾，因此一行没有换行符
 * 收尾，只能说明文件在这一行中途结束——也就是最后一次写入被打断。反过来，
 * 一行以换行符正常收尾却解不出来，说明那次写入完整落了盘，写下去的东西本身就是坏的，
 * 那不是撕裂而是损坏。两者在字节层面本来就可分，不该靠猜。
 */
export interface LineEntry {
  readonly raw: Uint8Array;
  readonly text: string;
  /** 行首在文件中的字节偏移。撕裂时它就是**截断点**。 */
  readonly start: number;
  /** 行末（含换行符）的字节偏移。 */
  readonly end: number;
  /** 是否以换行符收尾。未收尾的那一行必定是文件的最后一行。 */
  readonly terminated: boolean;
}

/**
 * 按行流式读取，避免把一整片读进内存（本地阈值可以是无限，文件可能很大）。
 *
 * 按**字节**切分而不是交给 `readline`：撕裂点要用于截断文件，而按字符切分拿不到
 * 可直接用于 `truncate` 的偏移量；`readline` 还会把"末行有没有换行符"这条唯一的
 * 判据抹平——它对两种情形都只吐一个字符串。
 */
export async function* readLineEntries(
  file: string,
  range: { readonly start?: number; readonly end?: number } = {},
): AsyncGenerator<LineEntry> {
  const input = createReadStream(file, range);
  let pending = Buffer.alloc(0);
  let start = range.start ?? 0;
  try {
    for await (const chunk of input) {
      pending = Buffer.concat([pending, chunk as Uint8Array]);
      for (let at = pending.indexOf(NEWLINE); at !== -1; at = pending.indexOf(NEWLINE)) {
        const end = start + at + 1;
        yield {
          raw: pending.subarray(0, at + 1),
          text: pending.subarray(0, at).toString('utf8'),
          start,
          end,
          terminated: true,
        };
        start = end;
        pending = pending.subarray(at + 1);
      }
    }
    if (pending.length > 0) {
      const end = start + pending.length;
      yield { raw: pending, text: pending.toString('utf8'), start, end, terminated: false };
    }
  } finally {
    input.destroy();
  }
}

/** 扫描结果。`truncateTo` 有值即末行被撕裂，好数据到该字节位置为止。 */
export interface SegmentScan {
  readonly stats: SegmentStats;
  readonly truncateTo: number | undefined;
}

export interface ScanOptions {
  /**
   * 是否容忍**末行撕裂**。
   *
   * **只有末片能给 `true`**（design §8）：滚动出去的旧片早就写完了，它里面的任何
   * 损坏都不可能是"最后一次写入被打断"。给错了这个开关，一处真正的中间损坏
   * 会被当成"读完了"，一次数据事故从此变成一场对着并不存在的 bug 的搜捕。
   */
  readonly tolerateTornTail?: boolean | undefined;
}

/**
 * 统计一片的序号区间与条数。分片一旦滚动就不再变化，调用方可安全缓存结果。
 *
 * 字节数由行偏移直接算出而不是另做一次 `stat`：撕裂时要报告的是**截断之后**的大小，
 * 而 `stat` 给的是还带着那半截字节的大小——差出来的那几十字节会被当成分片余量。
 */
export async function scanSegment(file: string, options: ScanOptions = {}): Promise<SegmentScan> {
  let fromSeq = 0;
  let toSeq = 0;
  let count = 0;
  let bytes = 0;
  let truncateTo: number | undefined;
  for await (const entry of readLineEntries(file)) {
    let seq: number;
    try {
      seq = decodeLine(entry.text, file).seq;
    } catch (error) {
      if (options.tolerateTornTail !== true || entry.terminated) {
        throw error;
      }
      truncateTo = entry.start;
      break;
    }
    if (count === 0) {
      fromSeq = seq;
    }
    toSeq = seq;
    count += 1;
    bytes = entry.end;
  }
  return {
    stats: { fromSeq: count === 0 ? toSeq + 1 : fromSeq, toSeq, count, bytes },
    truncateTo,
  };
}

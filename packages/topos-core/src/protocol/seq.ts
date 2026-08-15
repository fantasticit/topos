/**
 * 序号分配与断线续传。
 *
 * `seq` 在一个方向内严格递增，客户端据此声明"我收到哪儿了"，服务端只补发之后的帧。
 * 这是"重放全部再接直播"式订阅的解药——后者在重连时会把文本重复拼一遍。
 *
 * 补发失败要**明说**：缓冲区已滚掉请求位置报 `gap`，客户端超前报 `ahead`。
 * 悄悄返回一段有洞的差量，比不补发更糟。
 */
import type { AgentEvent } from './events.js';
import type {
  EventFrame,
  FrameBase,
  InterruptFrame,
  ReplyFrame,
  RequestFrame,
  ResumeFrame,
  ServerFrame,
} from './frames.js';
import type { AgentRequest, ReplyPayload } from './requests.js';
import { PROTOCOL_MAJOR_VERSION, PROTOCOL_MINOR_VERSION, versionFields } from './version.js';

export interface SeqCounter {
  next(): number;
  readonly last: number;
}

/** 从 `from + 1` 开始发号；缺省即从 1 开始。 */
export function createSeqCounter(from = 0): SeqCounter {
  let last = from;
  return {
    next(): number {
      last += 1;
      return last;
    },
    get last(): number {
      return last;
    },
  };
}

export interface FrameFactoryOptions {
  readonly runId: string;
  /** 时间源，便于测试注入确定值。 */
  readonly now?: () => number;
  /** 发出帧所用的协议**主**版本，缺省为本端主版本。 */
  readonly version?: number;
  /** 发出帧所用的协议**次**版本，缺省为本端次版本；为 0 时不写出 `vMinor` 字段。 */
  readonly minorVersion?: number;
}

/** 帧头（版本 + 路由字段），两个方向共用。 */
type FrameHead = Pick<FrameBase, 'v' | 'vMinor' | 'runId' | 'seq' | 'ts'>;

function makeHead(options: FrameFactoryOptions, seq: number, ts: number): FrameHead {
  return {
    ...versionFields({
      major: options.version ?? PROTOCOL_MAJOR_VERSION,
      minor: options.minorVersion ?? PROTOCOL_MINOR_VERSION,
    }),
    runId: options.runId,
    seq,
    ts,
  };
}

export type ResumeResult =
  | { readonly ok: true; readonly frames: readonly ServerFrame[] }
  /** 请求位置早于缓冲区起点，差量会有洞；`earliestSeq` 是仍可补发的最早序号。 */
  | { readonly ok: false; readonly reason: 'gap'; readonly earliestSeq: number }
  /** 客户端声称收到的序号本端从未发出。 */
  | { readonly ok: false; readonly reason: 'ahead'; readonly lastSeq: number };

export interface ServerJournalOptions extends FrameFactoryOptions {
  /** 保留的最近帧数；缺省不限。滚掉之后的续传请求会得到 `gap`。 */
  readonly retain?: number;
}

export interface ServerJournal {
  readonly runId: string;
  readonly lastSeq: number;
  event(event: AgentEvent): EventFrame;
  request(id: string, request: AgentRequest): RequestFrame;
  /** 取 `fromSeq` 之后的全部帧。`fromSeq === 0` 表示从头要。 */
  resume(fromSeq: number): ResumeResult;
}

export function createServerJournal(options: ServerJournalOptions): ServerJournal {
  const now = options.now ?? Date.now;
  const counter = createSeqCounter();
  const buffer: ServerFrame[] = [];

  const record = <T extends ServerFrame>(frame: T): T => {
    buffer.push(frame);
    if (options.retain !== undefined && buffer.length > options.retain) {
      buffer.splice(0, buffer.length - options.retain);
    }
    return frame;
  };

  const head = (): FrameHead => makeHead(options, counter.next(), now());

  return {
    runId: options.runId,
    get lastSeq(): number {
      return counter.last;
    },
    event(event: AgentEvent): EventFrame {
      return record({ ...head(), kind: 'event', event });
    },
    request(id: string, request: AgentRequest): RequestFrame {
      return record({ ...head(), kind: 'request', id, request });
    },
    resume(fromSeq: number): ResumeResult {
      if (fromSeq > counter.last) {
        return { ok: false, reason: 'ahead', lastSeq: counter.last };
      }
      const earliest = buffer[0]?.seq ?? counter.last + 1;
      if (fromSeq + 1 < earliest) {
        return { ok: false, reason: 'gap', earliestSeq: earliest };
      }
      return { ok: true, frames: buffer.filter((frame) => frame.seq > fromSeq) };
    },
  };
}

export interface ClientFrameFactory {
  readonly runId: string;
  readonly lastSeq: number;
  reply(id: string, payload: ReplyPayload): ReplyFrame;
  interrupt(reason?: string): InterruptFrame;
  resume(fromSeq: number): ResumeFrame;
}

/** 客户端帧的序号自成一路，与服务端序号互不干扰。 */
export function createClientFrames(options: FrameFactoryOptions): ClientFrameFactory {
  const now = options.now ?? Date.now;
  const counter = createSeqCounter();

  const head = (): FrameHead => makeHead(options, counter.next(), now());

  return {
    runId: options.runId,
    get lastSeq(): number {
      return counter.last;
    },
    reply(id: string, payload: ReplyPayload): ReplyFrame {
      return { ...head(), kind: 'reply', id, payload };
    },
    interrupt(reason?: string): InterruptFrame {
      // 不带原因时不写出 reason 字段，避免 JSON 里出现 null。
      return reason === undefined
        ? { ...head(), kind: 'interrupt' }
        : { ...head(), kind: 'interrupt', reason };
    },
    resume(fromSeq: number): ResumeFrame {
      return { ...head(), kind: 'resume', fromSeq };
    },
  };
}

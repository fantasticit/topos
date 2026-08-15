/**
 * **全包唯一一处**把帧变成字节、又把字节变回帧的地方（design D1）。
 *
 * 同进程传输与 stdio 传输的差别，到这里为止只剩下 `WirePort` 的实现——
 * 一个把行推进内存队列，一个把行写进管道。编码、版本校验、方向校验、
 * 逃生舱归一化，两者走的是同一段代码，因为它们调用的是同一个函数。
 *
 * 这正是「命令行是协议的验证器」得以成立的技术前提：如果同进程走的是
 * `listener(frame)` 这样的直接函数调用，那么它验证的只是自己的函数调用约定，
 * 协议里那些真正容易出错的东西——版本字段、未知类型、`undefined` 在 JSON 里
 * 会消失、对象引用不能跨进程——一个都碰不到。
 */
import { decodeClientFrame, decodeServerFrame, encodeFrame } from '@topos/core/protocol';
import type { ClientFrame, DecodeResult, ServerFrame } from '@topos/core/protocol';

import { createEmitter, createLatch, createReplayEmitter } from './emitter.js';
import type {
  ClientTransport,
  DecodeFailure,
  ServerTransport,
  Unsubscribe,
  WireCloseReason,
  WireLine,
  WirePort,
} from './types.js';

/** 一个方向的解码器。签名刻意与 `decodeServerFrame` / `decodeClientFrame` 一致。 */
type FrameDecoder<T> = (line: WireLine) => DecodeResult<T>;

interface PipeParts<T> {
  readonly frames: ReturnType<typeof createEmitter<T>>;
  readonly failures: ReturnType<typeof createEmitter<DecodeFailure>>;
  readonly closing: ReturnType<typeof createLatch<WireCloseReason>>;
  send(frame: ServerFrame | ClientFrame): void;
  get closed(): boolean;
  close(): Promise<void>;
}

/**
 * 把一根「只搬字符串的线」接成一个「认识帧的端」。
 *
 * 关闭后写入是**静默丢弃而非抛异常**：链路关闭与最后一帧发出之间天然存在竞态
 * （对端进程先退出的一瞬间，本端可能刚好在写），把它变成异常会让每个调用点都得 try。
 * 关闭本身是可观测的（`onClose`），要区分"发出去了"与"没发出去"的调用方看得到。
 */
function createPipe<T>(port: WirePort, decode: FrameDecoder<T>): PipeParts<T> {
  // 补发式：订阅必然晚于「传输被接起来」，中间到达的帧不能丢（见 emitter.ts）。
  const frames = createReplayEmitter<T>();
  const failures = createReplayEmitter<DecodeFailure>();
  const closing = createLatch<WireCloseReason>();
  let closed = false;

  const markClosed = (reason: WireCloseReason): void => {
    closed = true;
    closing.settle(reason);
  };

  port.onLine((line) => {
    // 关闭之后一律不再交付。链路上可能还压着已入队的行，而调用方在 `close()`
    // 返回之后有权认为"不会再有帧了"——否则它已经拆掉的状态会被再喂一口。
    if (closed) {
      return;
    }
    const decoded = decode(line);
    if (decoded.ok) {
      frames.emit(decoded.frame);
      return;
    }
    failures.emit({ error: decoded.error, line });
  });

  port.onClose(markClosed);

  return {
    frames,
    failures,
    closing,
    send(frame): void {
      if (closed) {
        return;
      }
      port.write(encodeFrame(frame));
    },
    get closed(): boolean {
      return closed;
    },
    async close(): Promise<void> {
      markClosed({ origin: 'local' });
      await port.close();
    },
  };
}

/** 客户端侧：发 `ClientFrame`，收并解码 `ServerFrame`。命令行站在这一端。 */
export function createClientTransport(port: WirePort): ClientTransport {
  const pipe = createPipe<ServerFrame>(port, decodeServerFrame);
  return {
    send(frame: ClientFrame): void {
      pipe.send(frame);
    },
    onServerFrame(listener: (frame: ServerFrame) => void): Unsubscribe {
      return pipe.frames.add(listener);
    },
    onDecodeFailure(listener: (failure: DecodeFailure) => void): Unsubscribe {
      return pipe.failures.add(listener);
    },
    onClose(listener: (reason: WireCloseReason) => void): Unsubscribe {
      return pipe.closing.add(listener);
    },
    get closed(): boolean {
      return pipe.closed;
    },
    close: pipe.close,
  };
}

/** 运行时侧：发 `ServerFrame`，收并解码 `ClientFrame`。 */
export function createServerTransport(port: WirePort): ServerTransport {
  const pipe = createPipe<ClientFrame>(port, decodeClientFrame);
  return {
    send(frame: ServerFrame): void {
      pipe.send(frame);
    },
    onClientFrame(listener: (frame: ClientFrame) => void): Unsubscribe {
      return pipe.frames.add(listener);
    },
    onDecodeFailure(listener: (failure: DecodeFailure) => void): Unsubscribe {
      return pipe.failures.add(listener);
    },
    onClose(listener: (reason: WireCloseReason) => void): Unsubscribe {
      return pipe.closing.add(listener);
    },
    get closed(): boolean {
      return pipe.closed;
    },
    close: pipe.close,
  };
}

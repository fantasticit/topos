/**
 * 传输层的词汇表（design D1）。
 *
 * 这里只有两个概念，而**它们之间的边界就是本层存在的理由**：
 *
 *  - **`WirePort`（线）** 只搬一行文本。它不认识帧、不认识协议版本、更不认识事件类型。
 *    同进程的实现把行放进内存队列，stdio 的实现把行写进子进程的标准输入输出。
 *  - **`ClientTransport` / `ServerTransport`（端）** 认识帧，且**只能靠 `WirePort` 说话**。
 *    编码与解码全在 `codec-pipe.ts` 一处完成，两种传输共用同一份。
 *
 * 这个划分不是为了整洁，而是为了让「同进程也走完整编解码」成为**结构事实而非纪律**：
 * 端与端之间的唯一通道类型是 `string`，想绕过编解码就得另造一条通道——
 * 而另造的那条通道在 `test/transport/codec-conformance.ts` 的一致性检查下会当场露馅
 * （未知事件类型不走逃生舱、坏版本的帧被投递出去、发送方的对象引用直接漏到接收方）。
 */
import type { ClientFrame, DecodeError, ServerFrame } from '@topos/core/protocol';

/** 线上的一行。`encodeFrame` 的产物，永不含裸换行。 */
export type WireLine = string;

/** 取消订阅。 */
export type Unsubscribe = () => void;

/**
 * 一根**只会搬字符串**的线。
 *
 * `onLine` 交付的必须是**不含行分隔符**的单行；分帧（缓冲、拆行、处理半行）是线自己的事，
 * 端不该知道对面用的是换行符还是别的什么。
 */
export interface WirePort {
  write(line: WireLine): void;
  onLine(listener: (line: WireLine) => void): Unsubscribe;
  /** 线断了（对端关闭、进程退出）。**关闭是事件，不是异常**——它是正常结局之一。 */
  onClose(listener: (reason: WireCloseReason) => void): Unsubscribe;
  close(): Promise<void>;
}

/** 线的关闭缘由。`local` = 本端主动关；`remote` = 对端先走；`error` = 线自己坏了。 */
export interface WireCloseReason {
  readonly origin: 'local' | 'remote' | 'error';
  readonly detail?: string;
}

/**
 * 解码失败的通知。
 *
 * **不静默丢弃**：来路不明的字节是常态，但"收到了我解不开的东西"与"什么都没收到"
 * 是两件事。前者说明对端在发我们不认识的形状，后者说明链路空着——
 * 把它们合并，调试一次协议不匹配就得靠猜。
 */
export interface DecodeFailure {
  readonly error: DecodeError;
  readonly line: WireLine;
}

/** 两个方向共有的部分。差别只在收发的帧属于哪个方向。 */
interface TransportBase {
  onDecodeFailure(listener: (failure: DecodeFailure) => void): Unsubscribe;
  onClose(listener: (reason: WireCloseReason) => void): Unsubscribe;
  readonly closed: boolean;
  close(): Promise<void>;
}

/** 客户端侧：发客户端帧，收服务端帧。命令行站在这一端。 */
export interface ClientTransport extends TransportBase {
  send(frame: ClientFrame): void;
  onServerFrame(listener: (frame: ServerFrame) => void): Unsubscribe;
}

/** 运行时侧：发服务端帧，收客户端帧。 */
export interface ServerTransport extends TransportBase {
  send(frame: ServerFrame): void;
  onClientFrame(listener: (frame: ClientFrame) => void): Unsubscribe;
}

/** 一对已经接好的端。同进程与 stdio 都产出这个形状，测试因此可以对二者跑同一套用例。 */
export interface TransportPair {
  readonly client: ClientTransport;
  readonly server: ServerTransport;
}

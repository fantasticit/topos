import { createHash } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';

/**
 * **一条消息攒到多大就不再攒**——这个数从协议层取，本文件只是它的执行者。
 *
 * 上限的主人确实在收的这一侧（重组是必需的，但它引进了一个放大面：从前每帧交付完
 * 就撒手，现在分片会一直留在内存里。一个坏客户端一直发 `FIN=0`，**一条连接就能把
 * sidecar 撑到 OOM**）。但界面要在把几十 MB base64 发出去**之前**说清这一趟走不走
 * 得通，于是这个数必须两端共享。
 *
 * 此前这里是一份本地字面量 `32 * 1024 * 1024`，与协议层那个恰好相等所以一直无症状。
 * **恰好相等不是同一个数**：只改一处的那天，界面会放行一条本侧当场拒收的消息，
 * 而代价不是这一次操作失败，是整条控制面连接被关掉（RFC 6455 的 1009）——
 * 控制面是页面唯一那条连接，断了就是整个界面掉线重连。
 */
import { MAX_CONTROL_MESSAGE_BYTES } from '@topos/core';

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const OP_CONT = 0x0;
const OP_TEXT = 0x1;
const OP_CLOSE = 0x8;
const OP_PING = 0x9;
const OP_PONG = 0xa;

export type TextHandler = (text: string) => void | Promise<void>;

export interface WsSocket {
  send(text: string): void;
  close(): void;
  readonly closed: boolean;
}

function acceptKey(key: string): string {
  return createHash('sha1').update(`${key}${GUID}`).digest('base64');
}

function encodeFrame(opcode: number, payload: Buffer): Buffer {
  const length = payload.length;
  let header: Buffer;
  if (length < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x80 | opcode;
    header[1] = length;
  } else if (length < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(length, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeUInt32BE(0, 2);
    header.writeUInt32BE(length, 6);
  }
  return Buffer.concat([header, payload]);
}

/** 帧头最长多少：2 字节基本头 + 8 字节 64 位长度 + 4 字节掩码。 */
const MAX_HEADER_BYTES = 14;

/**
 * 只看帧头，算出**这一帧总共占多少字节**、以及它的载荷有多大。
 *
 * 存在的理由是性能上的：有了它，载荷还没收全时**根本不必把分片合并起来**——
 * 而合并正是那条 O(n²) 的来源（每个 TCP 分片都把已收到的全部重抄一遍）。
 * 头最多 14 字节，从分片队列里凑出来是 O(1)。
 *
 * 头本身还不够长就回 `undefined`：那不是错，是「再等等」。
 */
function frameSizeOf(head: Buffer): { total: number; payload: number } | undefined {
  if (head.length < 2) {
    return undefined;
  }
  const byte2 = head[1] ?? 0;
  const masked = (byte2 & 0x80) !== 0;
  let length = byte2 & 0x7f;
  let offset = 2;
  if (length === 126) {
    if (head.length < 4) {
      return undefined;
    }
    length = head.readUInt16BE(2);
    offset = 4;
  } else if (length === 127) {
    if (head.length < 10) {
      return undefined;
    }
    length = head.readUInt32BE(6);
    offset = 10;
  }
  return { total: offset + (masked ? 4 : 0) + length, payload: length };
}

/** 从分片队列里凑出开头那不超过 14 字节，**不合并整体**。 */
function peekHead(chunks: readonly Buffer[]): Buffer {
  const parts: Buffer[] = [];
  let taken = 0;
  for (const chunk of chunks) {
    parts.push(chunk.subarray(0, MAX_HEADER_BYTES - taken));
    taken += Math.min(chunk.length, MAX_HEADER_BYTES - taken);
    if (taken >= MAX_HEADER_BYTES) {
      break;
    }
  }
  return parts.length === 1 ? (parts[0] ?? Buffer.alloc(0)) : Buffer.concat(parts);
}

function decodeFrame(
  buffer: Buffer,
): { opcode: number; fin: boolean; payload: Buffer; rest: Buffer } | null {
  if (buffer.length < 2) {
    return null;
  }
  const byte1 = buffer[0];
  const byte2 = buffer[1];
  if (byte1 === undefined || byte2 === undefined) {
    return null;
  }
  const fin = (byte1 & 0x80) !== 0;
  const opcode = byte1 & 0x0f;
  const masked = (byte2 & 0x80) !== 0;
  let length = byte2 & 0x7f;
  let offset = 2;
  if (length === 126) {
    if (buffer.length < 4) {
      return null;
    }
    length = buffer.readUInt16BE(2);
    offset = 4;
  } else if (length === 127) {
    if (buffer.length < 10) {
      return null;
    }
    length = buffer.readUInt32BE(6);
    offset = 10;
  }
  const maskLength = masked ? 4 : 0;
  if (buffer.length < offset + maskLength + length) {
    return null;
  }
  let payload = buffer.subarray(offset + maskLength, offset + maskLength + length);
  if (masked) {
    const mask = buffer.subarray(offset, offset + 4);
    const unmasked = Buffer.alloc(payload.length);
    for (let i = 0; i < payload.length; i += 1) {
      const maskByte = mask[i % 4];
      const source = payload[i];
      if (maskByte === undefined || source === undefined) {
        continue;
      }
      unmasked[i] = source ^ maskByte;
    }
    payload = unmasked;
  }
  return { opcode, fin, payload, rest: buffer.subarray(offset + maskLength + length) };
}

/**
 * RFC 6455：一条文本消息可以拆成「TEXT + CONTINUATION*」。WKWebView 对大
 * 载荷就会这么拆；把每一帧当完整消息，JSON-RPC 会在第一片上直接解析失败。
 *
 * **必须先 `Buffer.concat` 再一次性解码**：逐片 `toString('utf8')` 再拼接，会把
 * 劈在分片边界上的多字节字符变成两个替换字符（皮肤名缺省就是中文），
 * 而那会让 `JSON.parse` 当场失败——正是重组要修的那个故障换个触发条件回来。
 *
 * `text` 与 `overflow` 互斥：后者表示这条消息已经超过上限，调用方该关掉连接。
 */
function takeCompleteText(
  pending: Buffer[] | null,
  opcode: number,
  fin: boolean,
  payload: Buffer,
): { pending: Buffer[] | null; text: string | undefined; overflow?: boolean } {
  if (opcode === OP_TEXT) {
    if (!fin) {
      return { pending: [payload], text: undefined };
    }
    return { pending: null, text: payload.toString('utf8') };
  }
  if (opcode !== OP_CONT || pending === null) {
    return { pending, text: undefined };
  }
  // **原地 push，不是 `[...pending, payload]`**：后者每帧复制整个数组，
  // 分片数 n 就是 O(n²)（两万片实测 596ms）。
  pending.push(payload);
  const total = pending.reduce((sum, part) => sum + part.length, 0);
  if (total > MAX_CONTROL_MESSAGE_BYTES) {
    return { pending: null, text: undefined, overflow: true };
  }
  if (!fin) {
    return { pending, text: undefined };
  }
  return { pending: null, text: Buffer.concat(pending).toString('utf8') };
}

export function completeHandshake(request: IncomingMessage, socket: Duplex): void {
  const key = request.headers['sec-websocket-key'];
  if (typeof key !== 'string' || key.trim() === '') {
    socket.destroy();
    return;
  }
  const response = [
    'HTTP/1.1 101 Switching Protocols',
    'Upgrade: websocket',
    'Connection: Upgrade',
    `Sec-WebSocket-Accept: ${acceptKey(key)}`,
    '',
    '',
  ].join('\r\n');
  socket.write(response);
}

/**
 * 消息处理失败时的出口。**不给即静默丢弃**——但无论如何都不会变成一个
 * 无人处理的 rejection。
 */
export type WsErrorHandler = (error: unknown) => void;

export function attachWs(socket: Duplex, onText: TextHandler, onError?: WsErrorHandler): WsSocket {
  /** 收到但还没解成帧的 TCP 分片。**攒着不合并**，理由见 `data` 处理里那段。 */
  let chunks: Buffer[] = [];
  let buffered = 0;
  let pending: Buffer[] | null = null;
  let closed = false;

  const send = (text: string): void => {
    if (closed) {
      return;
    }
    socket.write(encodeFrame(OP_TEXT, Buffer.from(text, 'utf8')));
  };

  const close = (): void => {
    if (closed) {
      return;
    }
    closed = true;
    try {
      socket.write(encodeFrame(OP_CLOSE, Buffer.alloc(0)));
    } catch {
      // 对端已关。
    }
    socket.end();
  };

  socket.on('data', (chunk: Buffer) => {
    chunks.push(chunk);
    buffered += chunk.length;
    for (;;) {
      /*
       * **载荷没收全就别合并。**
       *
       * 从前这里是每来一个 TCP 分片就 `Buffer.concat([buffer, chunk])` 再
       * `Buffer.from(...)`——已收到的全部数据重抄两遍，收一条 n 字节的消息要复制
       * O(n²) 字节（实测 16 MB 要 454 ms、40 MB 要 4.3 s）。而帧头最多 14 字节就
       * 说得出这一帧总共多大，凑那 14 字节是 O(1)：够了才合并一次，不够就直接回去等。
       */
      const size = frameSizeOf(peekHead(chunks));
      if (size === undefined || buffered < size.total) {
        return;
      }
      /*
       * **上限在这里挡，而不是攒完再说。**
       *
       * 从前这道闸只在分片重组那一支（`takeCompleteText`）检查，发单帧的客户端
       * 完全不受限——实测 40 MB 单帧畅通无阻。而这个常量存在的理由正是
       * 「一条连接就能把 sidecar 撑到 OOM」，只挡分片等于把门锁在没关的窗户旁边。
       */
      if (size.payload > MAX_CONTROL_MESSAGE_BYTES) {
        onError?.(
          new Error(
            `一帧载荷 ${String(size.payload)} 字节超过上限 ${String(MAX_CONTROL_MESSAGE_BYTES)}，已断开。`,
          ),
        );
        close();
        return;
      }
      // 单片时直接用它：合并一个元素的数组是一次没必要的整份复制。
      const buffer =
        chunks.length === 1 ? (chunks[0] ?? Buffer.alloc(0)) : Buffer.concat(chunks, buffered);
      const frame = decodeFrame(buffer);
      if (frame === null) {
        return;
      }
      chunks = frame.rest.length === 0 ? [] : [frame.rest];
      buffered = frame.rest.length;
      if (frame.opcode === OP_CLOSE) {
        close();
        return;
      }
      if (frame.opcode === OP_PING) {
        socket.write(encodeFrame(OP_PONG, frame.payload));
        continue;
      }
      const taken = takeCompleteText(pending, frame.opcode, frame.fin, frame.payload);
      pending = taken.pending;
      if (taken.overflow === true) {
        /*
         * 一条永不结束的消息：**关掉这条连接**，不许继续攒。留痕是必须的——
         * 静默关连接与"网络抖了一下"在客户端看来一模一样。
         */
        onError?.(
          new Error(`一条消息超过 ${String(MAX_CONTROL_MESSAGE_BYTES)} 字节仍未结束，已断开。`),
        );
        close();
        return;
      }
      if (taken.text === undefined) {
        continue;
      }
      const text = taken.text;
      /*
       * **必须接住**。
       *
       * `onText` 是异步的，此前这里是 `void onText(...)`——丢掉那个 promise，
       * 它 reject 时就是一个无人处理的 rejection，而 Node 22 对此的默认反应是
       * 打印堆栈并**退出进程**。实测撞到过：客户端订阅一个内存里没有的会话，
       * 处理函数抛出，整个 sidecar 连同其余所有会话一起死，用户看到的是一串
       * `ECONNRESET`。
       *
       * 一条坏消息只该毁掉它自己：**连接留着，后一条照常处理**。
       */
      // `TextHandler` 允许同步返回，因此包一层再接——同步抛出同样要接住。
      void (async () => onText(text))().catch((error: unknown) => {
        onError?.(error);
      });
    }
  });

  /*
   * **对端读完了就收尾。WebSocket 没有"半关"这回事。**
   *
   * 这三行修的是一条会把整个后台服务卡死的缺陷，理由必须写全：
   *
   * `http.Server` 造 socket 时给的是 **`allowHalfOpen: true`**（Node 自己的
   * `_http_server.js` 里写死的，HTTP 需要"收完请求还能继续写应答"）。而 `'upgrade'`
   * 之后这条 socket 连同它的全部生命周期一并交给了我们。于是对端一断（进程没了、
   * 页面卸载了、窗口关了），本侧收到 EOF、emit 一次 `'end'`——**然后什么都不再发生**：
   * 没人 `end()`、没人 `destroy()`，socket 对象与它那个 fd 就此长驻，
   * **`'close'` 永远不会 emit**。
   *
   * 现场长这样（真实抓到过）：`lsof` 里一条 `TCP …->… (CLOSED)`，TCP 两侧都走完了，
   * 而后台服务这一侧的 fd 还开着。挂在 `'close'` 上的每一件事都随之停摆——其中一件是
   * `listen.ts` 里的 `book.clientClosed()`，也就是"客户端名额还回去、盘上补一份新的
   * 引导凭据"。结果是用户关掉窗口再打开，读到一句「后台服务当前已有一个客户端在连接」，
   * 而那一刻**一条连接都没有**。
   *
   * 为什么是 `end()` 而不是 `destroy()`：还没写出去的帧要让它写完。读完即无可读，
   * Node 随后自己 `destroy()`，`'close'` 照常。
   */
  socket.on('end', () => {
    socket.end();
  });

  socket.on('close', () => {
    closed = true;
  });

  return {
    send,
    close,
    get closed() {
      return closed;
    },
  };
}

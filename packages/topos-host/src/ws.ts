import { createHash } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';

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
 * 一条消息攒到多大就不再攒。
 *
 * 重组本身是必需的（见 `takeCompleteText`），但它引进了一个放大面：从前每帧交付完
 * 就撒手，现在分片会一直留在内存里。一个坏客户端（或被截断的连接）一直发 `FIN=0`，
 * **一条连接就能把 sidecar 撑到 OOM**——控制面除了握手令牌之外没有任何帧尺寸门。
 *
 * 32 MB 的选法：最大的真实载荷是主题图（几 MB 的 data URL），留一个量级的余量；
 * 超过它的不是正常客户端。
 */
const MAX_MESSAGE_BYTES = 32 * 1024 * 1024;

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
  if (total > MAX_MESSAGE_BYTES) {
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
  let buffer: Buffer = Buffer.alloc(0);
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
    buffer = Buffer.from(Buffer.concat([buffer, chunk]));
    for (;;) {
      const frame = decodeFrame(buffer);
      if (frame === null) {
        return;
      }
      buffer = frame.rest;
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
        onError?.(new Error(`一条消息超过 ${String(MAX_MESSAGE_BYTES)} 字节仍未结束，已断开。`));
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

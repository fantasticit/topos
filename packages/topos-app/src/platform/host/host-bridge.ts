import {
  parseClientEnvelope,
  type AgentEnvelope,
} from '@/platform/host/contracts/client-envelope.js';
import { agentUrl, controlUrl, type HostEndpoint } from './host-endpoint.js';
import {
  createPluginTopicClient,
  type OpenPluginTopicRequest,
  type PluginTopicSubscription,
} from './plugin-topic-client.js';
import { createRpcClient, type RpcClient } from './rpc-client.js';

export type {
  OpenPluginTopicRequest,
  PluginTopicClosure,
  PluginTopicEvent,
  PluginTopicSubscription,
} from './plugin-topic-client.js';

export interface SocketLike {
  addEventListener(
    type: 'open' | 'message' | 'error' | 'close',
    listener: (event: { data?: unknown }) => void,
  ): void;
  send(text: string): void;
  close(): void;
}

export type SocketCtor = new (url: string) => SocketLike;

/**
 * 握手失败的两种收场，各有一个**稳定的码**。
 *
 * 为什么要码：两条路给用户看的是**同一句话**（对用户而言"连不上"就是连不上，
 * 区分 `error` 事件与 `close` 事件只会让文案变成技术噪音），于是仅凭 message
 * **分不出这一次走的是哪条**。用例因此只能断"抛了 + 不含内部标识"——一份把两条
 * 路都接错、或者干脆只接一条的实现照样能过。
 *
 * 码是给程序读的那一栏，文案是给人读的那一栏，两栏分开正是
 * `control/rules/user-facing-copy.md` 那条「断结构不断措辞」得以成立的前提。
 */
export const BRIDGE_OPEN_ERRORED = 'BRIDGE_OPEN_ERRORED';
export const BRIDGE_OPEN_CLOSED = 'BRIDGE_OPEN_CLOSED';

export class HostBridgeError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'HostBridgeError';
    this.code = code;
  }
}

export interface HostBridge {
  /** 回环 HTTP 面的公开来源；这里只含端口，不含任何控制面凭据。 */
  readonly previewOrigin?: string | undefined;
  call(method: string, params?: Record<string, unknown>): Promise<unknown>;
  attach(sessionId: string, fromSeq?: number): void;
  subscribe(listener: (envelope: AgentEnvelope) => void): () => void;
  openPluginTopic?(request: OpenPluginTopicRequest): Promise<PluginTopicSubscription>;
  close(): void;
  readonly closed: Promise<void>;
}

/**
 * 建起两条通道。
 *
 * **两张票，不是一张。** `/control` 与 `/agent` 是两条连接，而票据兑现即作废——
 * 拿一张票去开第二条，服务端一定拒。这不是可以省的一次往返，是这条协议的形状。
 *
 * **票在这里现要**，不在 endpoint 上缓存：重连每一轮都会重新走到这里，于是每一轮
 * 拿的都是新票。缓存一张票的后果是第一次断线之后就再也连不上了。
 */
export async function openHostBridge(
  endpoint: HostEndpoint,
  sockets: SocketCtor = WebSocket as unknown as SocketCtor,
): Promise<HostBridge> {
  const [controlTicket, agentTicket] = await Promise.all([
    endpoint.mintTicket(),
    endpoint.mintTicket(),
  ]);
  const control = new sockets(controlUrl(endpoint, controlTicket));
  const agent = new sockets(agentUrl(endpoint, agentTicket));
  const listeners = new Set<(envelope: AgentEnvelope) => void>();
  return Promise.all([opened(control), opened(agent)]).then(
    () => {
      const rpc = bindRpc(control);
      const topics = createPluginTopicClient((body) => {
        agent.send(JSON.stringify(body));
      });
      /*
       * 通道死了就把在飞的调用**结算掉**。
       *
       * 少了这两行，sidecar 崩掉之后每个 `call` 都永远悬着：浏览器在 CLOSED 上
       * `send` 不抛不报，请求帧进了黑洞。上层看不到任何 rejection，于是"主题没保存上"
       * 这件事在界面、控制台、日志三处同时无声。
       */
      const dropped = (): void => {
        rpc.fail(new Error('与后台服务的连接已断开，本次操作未完成。应用会自动重连，请稍后重试。'));
      };
      control.addEventListener('close', dropped);
      control.addEventListener('error', dropped);
      agent.addEventListener('close', () => {
        topics.disconnect();
      });
      agent.addEventListener('error', () => {
        topics.disconnect();
      });
      agent.addEventListener('message', (event) => {
        const raw = parseSocketData(event.data);
        if (topics.handle(raw)) {
          return;
        }
        const envelope = parseClientEnvelope(raw);
        if (envelope !== undefined) {
          for (const listener of listeners) {
            listener(envelope);
          }
        }
      });
      return {
        previewOrigin: `http://127.0.0.1:${String(endpoint.port)}`,
        call: rpc.call.bind(rpc),
        attach(sessionId, fromSeq) {
          const body =
            fromSeq === undefined
              ? { type: 'attach', sessionId }
              : { type: 'attach', sessionId, fromSeq };
          agent.send(JSON.stringify(body));
        },
        subscribe(listener) {
          listeners.add(listener);
          return () => {
            listeners.delete(listener);
          };
        },
        openPluginTopic(request) {
          return topics.open(request);
        },
        close() {
          topics.disconnect();
          control.close();
          agent.close();
        },
        closed: Promise.race([untilClose(control), untilClose(agent)]).then(() => undefined),
      };
    },
    (error: unknown) => {
      control.close();
      agent.close();
      throw error;
    },
  );
}

function bindRpc(socket: SocketLike): RpcClient {
  return createRpcClient({
    send: (text) => {
      socket.send(text);
    },
    bind: (onMessage) => {
      socket.addEventListener('message', (event) => {
        onMessage(String(event.data ?? ''));
      });
    },
  });
}

/** 握手失败时用户看到的那句话。**两条路共用一句**，理由见 `HostBridgeError`。 */
const OPEN_FAILED_MESSAGE = '无法与后台服务建立连接。应用会自动重试；若持续失败，请重启应用。';

function opened(socket: SocketLike): Promise<void> {
  return new Promise((resolve, reject) => {
    socket.addEventListener('open', () => {
      resolve();
    });
    // 两条路给用户的是同一句话，**分得开的是码**（见 `HostBridgeError` 上的说明）。
    socket.addEventListener('error', () => {
      reject(new HostBridgeError(BRIDGE_OPEN_ERRORED, OPEN_FAILED_MESSAGE));
    });
    socket.addEventListener('close', () => {
      reject(new HostBridgeError(BRIDGE_OPEN_CLOSED, OPEN_FAILED_MESSAGE));
    });
  });
}

function untilClose(socket: SocketLike): Promise<void> {
  return new Promise((resolve) => {
    socket.addEventListener('close', () => {
      resolve();
    });
  });
}

function parseSocketData(data: unknown): unknown {
  if (typeof data !== 'string') {
    return data;
  }
  try {
    return JSON.parse(data) as unknown;
  } catch {
    return undefined;
  }
}

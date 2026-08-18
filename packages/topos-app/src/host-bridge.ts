import { agentUrl, controlUrl, type HostEndpoint } from './host-endpoint.js';
import { createRpcClient, type RpcClient } from './rpc-client.js';
import { parseClientEnvelope, type AgentEnvelope } from './live-state.js';

export interface SocketLike {
  addEventListener(
    type: 'open' | 'message' | 'error' | 'close',
    listener: (event: { data?: unknown }) => void,
  ): void;
  send(text: string): void;
  close(): void;
}

export type SocketCtor = new (url: string) => SocketLike;

export interface HostBridge {
  call(method: string, params?: Record<string, unknown>): Promise<unknown>;
  attach(sessionId: string, fromSeq?: number): void;
  subscribe(listener: (envelope: AgentEnvelope) => void): () => void;
  close(): void;
  readonly closed: Promise<void>;
}

export function openHostBridge(
  endpoint: HostEndpoint,
  sockets: SocketCtor = WebSocket as unknown as SocketCtor,
): Promise<HostBridge> {
  const control = new sockets(controlUrl(endpoint));
  const agent = new sockets(agentUrl(endpoint));
  const listeners = new Set<(envelope: AgentEnvelope) => void>();
  return Promise.all([opened(control), opened(agent)]).then(
    () => {
      const rpc = bindRpc(control);
      /*
       * 通道死了就把在飞的调用**结算掉**。
       *
       * 少了这两行，sidecar 崩掉之后每个 `call` 都永远悬着：浏览器在 CLOSED 上
       * `send` 不抛不报，请求帧进了黑洞。上层看不到任何 rejection，于是"主题没保存上"
       * 这件事在界面、控制台、日志三处同时无声。
       */
      const dropped = (): void => {
        rpc.fail(new Error('宿主通道已断开。'));
      };
      control.addEventListener('close', dropped);
      control.addEventListener('error', dropped);
      agent.addEventListener('message', (event) => {
        const envelope = parseEnvelopeText(event.data);
        if (envelope !== undefined) {
          for (const listener of listeners) {
            listener(envelope);
          }
        }
      });
      return {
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
        close() {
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

function opened(socket: SocketLike): Promise<void> {
  return new Promise((resolve, reject) => {
    socket.addEventListener('open', () => {
      resolve();
    });
    socket.addEventListener('error', () => {
      reject(new Error('宿主通道打开失败。'));
    });
    socket.addEventListener('close', () => {
      reject(new Error('宿主通道打开失败。'));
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

function parseEnvelopeText(data: unknown): AgentEnvelope | undefined {
  if (typeof data !== 'string') {
    return parseClientEnvelope(data);
  }
  try {
    return parseClientEnvelope(JSON.parse(data) as unknown);
  } catch {
    return undefined;
  }
}

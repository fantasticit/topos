export interface CollabLiveEvent {
  readonly cursor: string;
  readonly payload: Readonly<Record<string, unknown>> & { readonly pageId: string };
}

interface SocketLike {
  readonly readyState: number;
  addEventListener(type: string, handler: (event: { data?: unknown; code?: number }) => void): void;
  send(value: string): void;
  close(): void;
}

type SocketFactory = (url: string, protocols: readonly string[]) => SocketLike;

interface Subscriber {
  readonly key: string;
  readonly queue: CollabLiveEvent[];
  wake?: (() => void) | undefined;
}

function iteratorOf(
  subscriber: Subscriber,
  subscribers: Set<Subscriber>,
  signal: AbortSignal,
): AsyncIterableIterator<CollabLiveEvent> {
  let closed = false;
  const close = (): void => {
    closed = true;
    subscribers.delete(subscriber);
    subscriber.wake?.();
    signal.removeEventListener('abort', close);
  };
  signal.addEventListener('abort', close, { once: true });
  if (signal.aborted) {
    close();
  }
  return {
    async next() {
      while (!closed) {
        const value = subscriber.queue.shift();
        if (value !== undefined) {
          return { done: false as const, value };
        }
        await new Promise<void>((resolve) => {
          subscriber.wake = resolve;
        });
      }
      return { done: true as const, value: undefined };
    },
    async return() {
      close();
      return { done: true as const, value: undefined };
    },
    [Symbol.asyncIterator]() {
      return this;
    },
  };
}

function defaultSocket(url: string, protocols: readonly string[]): SocketLike {
  return new WebSocket(url, [...protocols]) as unknown as SocketLike;
}

function subscribeFor(
  key: string,
  signal: AbortSignal,
  subscribers: Set<Subscriber>,
): AsyncIterable<CollabLiveEvent> {
  const subscriber: Subscriber = { key, queue: [] };
  subscribers.add(subscriber);
  return iteratorOf(subscriber, subscribers, signal);
}

function sendCursor(
  socket: SocketLike | undefined,
  nodeId: string,
  offset: number,
  endOffset: number,
): void {
  if (socket?.readyState === 1) {
    socket.send(JSON.stringify({ type: 'cursor', nodeId, offset, endOffset }));
  }
}

interface Connection {
  readonly key: string;
  readonly pageId: string;
  readonly endpoint: string;
  readonly protocols: readonly string[];
  socket: SocketLike | undefined;
  retry: ReturnType<typeof setTimeout> | undefined;
  attempts: number;
}

function publisherFor(
  subscribers: Set<Subscriber>,
): (key: string, pageId: string, payload: Record<string, unknown>) => void {
  let sequence = 0;
  return (key, pageId, payload): void => {
    const change: CollabLiveEvent = { cursor: String(++sequence), payload: { ...payload, pageId } };
    for (const subscriber of subscribers) {
      if (subscriber.key === key) {
        if (subscriber.queue.length >= 128) {
          subscriber.queue.shift();
        }
        subscriber.queue.push(change);
        subscriber.wake?.();
        subscriber.wake = undefined;
      }
    }
  };
}

export function createCollabLive(socketFactory: SocketFactory = defaultSocket, retryBaseMs = 1000) {
  const connections = new Map<string, Connection>();
  const subscribers = new Set<Subscriber>();
  const socketKey = (key: string, pageId: string): string => `${key}\0${pageId}`;
  const publish = publisherFor(subscribers);
  const connect = (identity: string, connection: Connection): void => {
    const socket = socketFactory(connection.endpoint, connection.protocols);
    connection.socket = socket;
    socket.addEventListener('message', (event) => {
      if (connections.get(identity) !== connection || connection.socket !== socket) {
        return;
      }
      try {
        const value = JSON.parse(String(event.data)) as Record<string, unknown>;
        if (typeof value.type === 'string') {
          publish(connection.key, connection.pageId, value);
        }
      } catch {
        // 无效实时帧不成为页面事实；下一次重连会重新读取服务端。
      }
    });
    socket.addEventListener('open', () => {
      if (connections.get(identity) === connection && connection.socket === socket) {
        connection.attempts = 0;
        publish(connection.key, connection.pageId, { type: 'resync' });
      }
    });
    socket.addEventListener('close', (event) => {
      if (connections.get(identity) !== connection || connection.socket !== socket) {
        return;
      }
      connection.socket = undefined;
      publish(connection.key, connection.pageId, { type: 'disconnected' });
      if (event.code === 4003) {
        connections.delete(identity);
        publish(connection.key, connection.pageId, { type: 'access-revoked' });
        return;
      }
      const delay = Math.min(30_000, retryBaseMs * 2 ** Math.min(connection.attempts++, 5));
      connection.retry = setTimeout(() => {
        connection.retry = undefined;
        if (connections.get(identity) === connection) {
          connect(identity, connection);
        }
      }, delay);
    });
  };
  return {
    watch(key: string, url: string, token: string, pageId: string): void {
      const identity = socketKey(key, pageId);
      if (connections.has(identity)) {
        return;
      }
      const endpoint = `${url.replace(/^http/u, 'ws')}/v1/pages/${encodeURIComponent(pageId)}/live`;
      const connection: Connection = {
        key,
        pageId,
        endpoint,
        protocols: ['topos-v1', `token.${token}`],
        attempts: 0,
        socket: undefined,
        retry: undefined,
      };
      connections.set(identity, connection);
      connect(identity, connection);
    },
    unwatch(key: string, pageId: string): void {
      const identity = socketKey(key, pageId);
      const connection = connections.get(identity);
      connections.delete(identity);
      if (connection?.retry !== undefined) {
        clearTimeout(connection.retry);
      }
      connection?.socket?.close();
    },
    cursor(key: string, pageId: string, nodeId: string, offset: number, endOffset = offset): void {
      sendCursor(connections.get(socketKey(key, pageId))?.socket, nodeId, offset, endOffset);
    },
    subscribe(key: string, signal: AbortSignal): AsyncIterable<CollabLiveEvent> {
      return subscribeFor(key, signal, subscribers);
    },
    disconnect(key: string): void {
      for (const subscriber of subscribers) {
        if (subscriber.key === key) {
          subscriber.queue.length = 0;
        }
      }
      for (const identity of connections.keys()) {
        if (identity.startsWith(`${key}\0`)) {
          const pageId = identity.slice(key.length + 1);
          this.unwatch(key, pageId);
        }
      }
    },
  };
}

export const collabLive = createCollabLive();

import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Duplex } from 'node:stream';
import { URL } from 'node:url';

import { dispatchControl } from './control.js';
import { parseEnvelope } from './envelope.js';
import type { ToposHost } from './host.js';
import { TOKEN_HEADER, TOKEN_QUERY } from './types.js';
import { tokensEqual } from './token.js';
import { attachWs, completeHandshake, type WsSocket } from './ws.js';

export interface ListenOptions {
  readonly host: ToposHost;
  readonly token: string;
  readonly port?: number | undefined;
}

export interface ListeningHost {
  readonly token: string;
  readonly port: number;
  readonly address: string;
  readonly controlUrl: string;
  readonly agentUrl: string;
  close(): Promise<void>;
}

function tokenOf(request: IncomingMessage, url: URL): string | undefined {
  const header = request.headers[TOKEN_HEADER];
  if (typeof header === 'string' && header.length > 0) {
    return header;
  }
  if (Array.isArray(header) && header[0] !== undefined) {
    return header[0];
  }
  const query = url.searchParams.get(TOKEN_QUERY);
  return query === null ? undefined : query;
}

function isLoopback(address: string): boolean {
  return address === '127.0.0.1' || address === '::1' || address === 'localhost';
}

export function sidecarHello(listening: Pick<ListeningHost, 'port' | 'address' | 'token'>): string {
  return `${JSON.stringify({ port: listening.port, address: listening.address, token: listening.token })}\n`;
}

export function startListening(options: ListenOptions): Promise<ListeningHost> {
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    if (!tokensEqual(options.token, tokenOf(request, url))) {
      response.writeHead(401);
      response.end();
      return;
    }
    response.writeHead(404);
    response.end();
  });

  const sockets = new Set<Duplex>();
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => {
      sockets.delete(socket);
    });
  });

  server.on('upgrade', (request, socket) => {
    sockets.add(socket);
    socket.on('close', () => {
      sockets.delete(socket);
    });
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    if (!tokensEqual(options.token, tokenOf(request, url))) {
      socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    const path = url.pathname;
    if (path !== '/control' && path !== '/agent') {
      socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    completeHandshake(request, socket);
    if (path === '/control') {
      attachControl(options.host, socket);
      return;
    }
    attachAgent(options.host, socket);
  });

  return new Promise((resolve, reject) => {
    server.listen(options.port ?? 0, '127.0.0.1', () => {
      const bound = server.address() as AddressInfo;
      if (!isLoopback(bound.address)) {
        server.close();
        reject(new Error(`控制面绑定了非回环地址：${bound.address}`));
        return;
      }
      resolve(wrap(server, options.token, bound, sockets));
    });
    server.on('error', reject);
  });
}

function wrap(
  server: Server,
  token: string,
  bound: AddressInfo,
  sockets: Set<Duplex>,
): ListeningHost {
  return {
    token,
    port: bound.port,
    address: bound.address,
    controlUrl: `ws://127.0.0.1:${bound.port}/control`,
    agentUrl: `ws://127.0.0.1:${bound.port}/agent`,
    close: () =>
      new Promise((resolve, reject) => {
        for (const socket of sockets) {
          socket.destroy();
        }
        sockets.clear();
        server.closeAllConnections();
        server.close((error) => {
          if (error) {
            reject(error);
            return;
          }
          resolve();
        });
      }),
  };
}

function attachControl(host: ToposHost, socket: Duplex): void {
  const ws = attachWs(socket, async (text) => {
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      ws.send(
        JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: '非法 JSON' } }),
      );
      return;
    }
    const response = await dispatchControl(host, raw);
    ws.send(JSON.stringify(response));
  });
}

function attachAgent(host: ToposHost, socket: Duplex): void {
  const box: { socket?: WsSocket } = {};
  const listener = (envelope: ReturnType<typeof parseEnvelope>): void => {
    box.socket?.send(JSON.stringify(envelope));
  };
  const stop = host.onEnvelope(listener);
  box.socket = attachWs(
    socket,
    async (text) => {
      let raw: unknown;
      try {
        raw = JSON.parse(text);
      } catch {
        return;
      }
      const envelope = parseEnvelope(raw);
      if (envelope.type === 'attach') {
        host.attach(listener, envelope.sessionId, envelope.fromSeq ?? 0);
        // 历史会话在内存里一帧都没有：不补这一手，点开昨天那个会话是一片空白。
        await host.replayHistory(listener, envelope.sessionId);
        return;
      }
      if (envelope.type === 'detach') {
        host.detach(listener, envelope.sessionId);
      }
    },
    (error) => {
      /*
       * 一条 agent 消息处理失败。
       *
       * **只毁掉它自己**：连接留着，其余会话照常。此前这里没有出口，抛出会变成
       * 一个无人处理的 rejection，把整个 sidecar 打死。
       *
       * 写 stderr 而不是往回发一帧：agent 通道的信封是**会话事件**，凭空插一条
       * 协议里没有的错误帧，客户端只会把它当未知类型丢掉；而排障要的是这行日志。
       */
      process.stderr.write(
        `[agent] 处理消息失败：${error instanceof Error ? error.message : String(error)}\n`,
      );
    },
  );
  socket.on('close', stop);
}

export function boundAddresses(server: Server): readonly string[] {
  const address = server.address();
  if (address === null || typeof address === 'string') {
    return [];
  }
  return [address.address];
}

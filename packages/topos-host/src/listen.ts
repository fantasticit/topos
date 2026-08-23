import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Duplex } from 'node:stream';
import { URL } from 'node:url';

import { dispatchControl } from './control.js';
import { parseEnvelope } from './envelope.js';
import type { ToposHost } from './host.js';
import { serveHttp } from './http-face.js';
import { createTicketBook, type TicketBook } from './ticket.js';
import { TOKEN_HEADER, TOKEN_QUERY } from './types.js';
import { tokensEqual } from './token.js';
import { attachWs, completeHandshake, type WsSocket } from './ws.js';

export interface ListenOptions {
  readonly host: ToposHost;
  readonly token: string;
  readonly port?: number | undefined;
  /**
   * 一次性握手票据的账本。**不给就自己开一本**——不给不等于关掉这条路，
   * 关掉它就等于逼着页面继续拿长期令牌。
   */
  readonly tickets?: TicketBook | undefined;
}

export interface ListeningHost {
  readonly token: string;
  readonly port: number;
  readonly address: string;
  readonly controlUrl: string;
  readonly agentUrl: string;
  /**
   * 签一张只够建**一条** WebSocket 的票。壳与开发服拿它转交给页面，
   * 页面因此不必、也不再持有长期令牌。
   */
  mintTicket(): string;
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
  const tickets = options.tickets ?? createTicketBook();
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    /*
     * **HTTP 面只认长期令牌，一张票据都不认。**
     *
     * 票据的定义是"只能用于建立那一条 WebSocket"。让 HTTP 面也吃票据，等于把
     * 「一次性」改成「一次任意用途」——而这条路上最先撞见的就是一次走错路的
     * 请求（预取、favicon、开发服的探针）把用户手里那张票烧掉，页面于是连不上，
     * 且现场看起来像"凭证是错的"。
     *
     * 这条路上的凭证持有者只有壳与开发服，它们本来就拿着长期令牌。
     */
    if (!tokensEqual(options.token, tokenOf(request, url))) {
      response.writeHead(401);
      response.end();
      return;
    }
    void serveHttp({ host: options.host, tickets, request, response, url });
  });

  const sockets = new Set<Duplex>();
  /**
   * 一条连接的**全部**登记：进集合、关掉时出集合、**出错时不许炸**。
   *
   * 最后那一条是重点。`http.Server` 只替它自己管着的连接挂 `'error'`；一旦走
   * `'upgrade'`，Node 把 socket 连同它的错误处理一并交出来。此后对端发一个 RST
   * （页面刷新、客户端被杀、开发期热重载都会），socket 上就 emit 一个**没有监听者**
   * 的 `'error'`——EventEmitter 对此的反应是抛出去，Node 22 对无人处理的异常的反应
   * 是退出进程。**整个 sidecar 连同其余所有会话一起死**，用户看到的是对话跑到一半
   * 就没了下文。
   *
   * 对端断了没有第二种处置：这条连接已经没用了，销毁它，其余连接与会话照常。
   */
  const track = (socket: Duplex): void => {
    sockets.add(socket);
    socket.on('close', () => {
      sockets.delete(socket);
    });
    socket.on('error', () => {
      sockets.delete(socket);
      socket.destroy();
    });
  };
  server.on('connection', track);

  server.on('upgrade', (request, socket) => {
    // `connection` 已经登记过它了：这里再登记一次只会给同一条 socket 挂两组
    // 监听器，白往 MaxListeners 上顶。
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    const path = url.pathname;
    const known = path === '/control' || path === '/agent';
    const presented = tokenOf(request, url);
    /*
     * **长期令牌先判，且判到了就不再往票据那边走。**
     *
     * 顺序反过来的后果是长期令牌被当票据兑掉一次——`redeem` 对它当然是不认的，
     * 但把这两件事的先后写反，读代码的人就有理由以为长期令牌也是一次性的。
     * 它不是：壳与开发服靠它反复换票，它必须能反复用。
     *
     * **票据只在通道对得上时才兑。** `known` 挡在前面是因为兑现是有代价的动作
     * （兑掉就没了）：一次打到 `/nope` 的请求不该烧掉用户手里那张票，否则页面
     * 下一步的真连接会莫名其妙地被拒。
     */
    const allowed = tokensEqual(options.token, presented) || (known && tickets.redeem(presented));
    if (!allowed) {
      socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    if (!known) {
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
    let listening = false;
    server.listen(options.port ?? 0, '127.0.0.1', () => {
      const bound = server.address() as AddressInfo;
      if (!isLoopback(bound.address)) {
        server.close();
        reject(new Error(`控制面绑定了非回环地址：${bound.address}`));
        return;
      }
      listening = true;
      resolve(wrap(server, options.token, bound, sockets, tickets));
    });
    /*
     * **起来之后的错误不能静默丢掉。**
     *
     * `reject` 在 promise 已经 settle 之后是空操作，于是运行期的监听套接字错误
     * （EMFILE 之类）不会有任何一行日志，服务就那么停了——界面永远"连接中"，
     * 而机器上什么线索都没留下。
     */
    server.on('error', (error: unknown) => {
      if (listening) {
        process.stderr.write(`[topos-host] 监听出错：${String(error)}\n`);
        return;
      }
      reject(error instanceof Error ? error : new Error(String(error)));
    });
  });
}

function wrap(
  server: Server,
  token: string,
  bound: AddressInfo,
  sockets: Set<Duplex>,
  tickets: TicketBook,
): ListeningHost {
  return {
    token,
    port: bound.port,
    address: bound.address,
    controlUrl: `ws://127.0.0.1:${bound.port}/control`,
    agentUrl: `ws://127.0.0.1:${bound.port}/agent`,
    mintTicket: () => tickets.mint(),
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
  const ws = attachWs(
    socket,
    async (text) => {
      let raw: unknown;
      try {
        raw = JSON.parse(text);
      } catch {
        ws.send(
          JSON.stringify({
            jsonrpc: '2.0',
            id: null,
            error: { code: -32700, message: '非法 JSON' },
          }),
        );
        return;
      }
      const response = await dispatchControl(host, raw);
      ws.send(JSON.stringify(response));
    },
    /*
     * **控制面的处理失败也要留痕。**
     *
     * `attachWs` 的 `.catch(error => onError?.(error))` 在不给这一参时是彻底吞掉：
     * 某个方法返回了 `JSON.stringify` 序列化不了的东西（BigInt、循环引用）时，
     * 客户端那次 RPC 永远收不到应答，而 json-rpc 这边没有超时——界面就那么挂着，
     * 日志里一个字都没有。agent 那条通道早就传了这一参。
     */
    (error: unknown) => {
      process.stderr.write(`[topos-host] 控制面处理失败：${String(error)}\n`);
    },
  );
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

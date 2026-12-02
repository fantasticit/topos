import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Duplex } from 'node:stream';
import { URL } from 'node:url';

import {
  BOOTSTRAP_METHOD,
  bootstrapHttpResponse,
  bootstrapUnavailableResponse,
  presentedCredential,
  routeBootstrap,
  type BootstrapBook,
  type BootstrapHttpResponse,
} from './bootstrap-credential.js';
import { dispatchControl } from './control.js';
import { registerStorageProtectionConnection } from './storage/protection.js';
import { serveHtmlPreview } from './html-preview.js';
import { serveMediaPreview } from './media-preview.js';
import { parseEnvelope } from './envelope.js';
import type { ToposHost } from './host.js';
import { desktopSnapshotOf, serveHttp } from './http-face.js';
import { createTicketBook, type TicketBook } from './ticket.js';
import { TOKEN_HEADER, TOKEN_QUERY } from './types.js';
import { tokensEqual } from './token.js';
import { attachWs, completeHandshake, type WsSocket } from './ws.js';
import { servePluginSurface } from './plugin-surface.js';
import { createPluginTopicSession } from './plugin-topic-session.js';

export interface ListenOptions {
  readonly host: ToposHost;
  readonly token: string;
  readonly port?: number | undefined;
  /**
   * 一次性握手票据的账本。**不给就自己开一本**——不给不等于关掉这条路，
   * 关掉它就等于逼着页面继续拿长期令牌。
   */
  readonly tickets?: TicketBook | undefined;
  /**
   * 一次性引导凭据的账本。**取值函数，不是实例**。
   *
   * 这不是风格：账本要把端口写进盘上那份记录（`daemon-endpoint.ts`），而端口是
   * `startListening` 返回之后才知道的。传实例就得先绑端口再造账本再回头把账本塞进来，
   * 而"塞进来"那一步之前已经在收连接了——那段窗口里一次兑换请求会撞上一个不存在的账本。
   *
   * 不给即**这条路不存在**（落回 401 那道闸）：命令行与用例并不需要它，
   * 而占着一条自己答不出来的路，客户端读到的会是一句与真相无关的失败。
   */
  readonly bootstrap?: (() => BootstrapBook | undefined) | undefined;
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
  /**
   * 此刻**真的**还连着几个客户端。
   *
   * 它与 `BootstrapBook` 里那个由 `clientOpened` / `clientClosed` 加减出来的计数
   * **是两样东西**，而这正是它存在的理由：那个计数只有一个减回去的入口（socket 的
   * `'close'`），事件一旦不到就永久卡住——本轮修掉的那条缺陷就是这么来的。
   * 这里不读任何事件的结果，**当场从 socket 对象上问**：销毁了没有、还读不读得着。
   *
   * 为什么"读得着"就等于"对端还在"：这个端口**只绑回环**
   * （`startListening` 里那道 `isLoopback` 闸），对端与本进程在同一台机器上。
   * 同机进程一死，内核必然替它发出 FIN 或 RST，本侧必然收到 EOF——
   * 没有"对端悄悄消失、连接却看着完好"那一档（那一档要跨网络才出得来）。
   */
  liveClients(): number;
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

/**
 * 起来了，端口是这个。**一个凭证都不带**——这是本次改动砍掉的那半。
 *
 * ## 它从前是什么
 *
 * `sidecarHello` 把 `{port, address, **token**}` 打到 stdout，壳读那一行拿控制面的
 * 长期令牌。那条通道成立的前提**就是"壳 spawn 了它"**：管道两端是父子，中间不落盘。
 *
 * ## 为什么必须把令牌摘掉
 *
 * daemon 化之后本进程多半由 launchd / systemd 拉起，而它们对 stdout 的处置是
 * **重定向进一个日志文件或系统日志**。于是那把控制面全部方法的令牌
 * （`session.submit` / `model.channel.upsert`）会以明文长期躺在
 * 一份没人管权限、也没人轮转的文件里——这比 §4 刚刚修掉的那个洞更坏：`daemon.json`
 * 至少是 0600、至少是一次性的、至少兑掉就没了。**在同一次改动里一边堵一个洞一边开
 * 一个更大的，等于没改。**
 *
 * ## 为什么这一行不是干脆删掉
 *
 * 按需拉起那条路（§6.3：用户拒绝了自启，由壳拉起）需要一个"它起来了"的信号，否则壳
 * 只能盲等着轮询端点文件。留一行不带凭证的就绪通知，代价是零，买到的是那条路上的确定性。
 *
 * **它必须排在 `arm()` 之后**（`main.ts` 里的顺序）：壳看到这一行就会去读
 * `daemon.json`，而 `arm()` 落地之前那份记录里没有可兑的凭据。顺序写反的现象是
 * 壳第一次连接必然失败，且失败的样子与"被抢先兑走"一模一样。
 */
export function daemonReadyLine(listening: Pick<ListeningHost, 'port' | 'address'>): string {
  return `${JSON.stringify({ ready: true, address: listening.address, port: listening.port })}\n`;
}

export function startListening(options: ListenOptions): Promise<ListeningHost> {
  const tickets = options.tickets ?? createTicketBook();
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    /*
     * **兑换那条路排在 401 之前，顺序绝对不能反。**
     *
     * 兑换的前提就是"客户端手里还没有会话凭证"——那正是它来换凭证的原因。排在 401
     * 之后，这条路上一个客户端都过不来，而现场看起来像"凭证不对"：用户读到的是一句
     * 与真实原因无关的话，而真实原因是我们把两行代码写反了。
     *
     * 它**不放宽任何东西**：兑换自己带着一把只用一次的凭据，账本在
     * `bootstrap-credential.ts`，判据在内存里（盘上那份只是副本，自己往文件里塞一份
     * 是兑不过去的）。
     */
    if (servePublicHttp(options, liveClients, request, response, url)) {
      return;
    }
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
   * 鉴权过、握过手的那些客户端连接。**`sockets` 装的是这个端口上的全部连接**
   * （含被 401 挡下的、含普通 HTTP 的），拿它去数客户端会把任何一次探测都算成一个客户端。
   */
  const clients = new Set<Duplex>();
  const liveClients = (): number => {
    let live = 0;
    for (const socket of clients) {
      if (stillConnected(socket)) {
        live += 1;
      }
    }
    return live;
  };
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
    const known = path === '/control' || path === '/agent' || path === '/desktop-events';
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
    /*
     * **记账排在鉴权与握手之后，一条都不能提前。** 下面两笔账都受这条管。
     *
     * 提前的后果很具体：被 401 挡下的那些不是连接，把它们算进去，等于任何人往这个端口
     * 敲一下就能作废盘上那份还没兑的凭据——一条谁都能踩的拒绝服务，而它与"真的被抢先
     * 兑走"在用户那里长得一模一样。那次失败是整条一次性凭据裁决买到的**唯一**一样东西，
     * 把它变成噪声等于把它退了回去。
     *
     * **`once` 不是 `on`**：上面 `track()` 的 `error` 分支会 `destroy()` 这条 socket，
     * 而 `destroy()` 之后仍然 emit 一次 `close`。用 `on` 再叠一个别的出口，同一条连接
     * 就会被减两次——账上于是提前归零，盘上凭空多出一份没人认领、却仍然可兑的凭据。
     *
     * **第一笔是这个集合，第二笔才是账本，两笔各算各的。** 集合是
     * `liveClients()` 的原料，也就是"现在真的还连着几条"；账本那个计数记的是
     * "发生过几次连上、几次断开"。两者打架时以前者为准——理由写在
     * `ListeningHost.liveClients` 与 `BootstrapBook.reconcile` 上。
     */
    clients.add(socket);
    socket.once('close', () => {
      clients.delete(socket);
    });
    const book = options.bootstrap?.();
    if (book !== undefined) {
      void book.clientOpened();
      socket.once('close', () => {
        void book.clientClosed();
      });
    }
    if (path === '/control') {
      attachControl(options.host, socket);
      return;
    }
    if (path === '/desktop-events') {
      attachDesktopEvents(options.host, socket);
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
      resolve(
        wrap({ server, token: options.token, bound, sockets, clients, liveClients, tickets }),
      );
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

function servePublicHttp(
  options: ListenOptions,
  liveClients: () => number,
  request: IncomingMessage,
  response: ServerResponse,
  url: URL,
): boolean {
  if (serveBootstrap(options.bootstrap?.(), liveClients, request, response, url)) {
    return true;
  }
  if (serveHtmlPreview(options.host, request, response, url)) {
    return true;
  }
  if (url.pathname.startsWith('/media-preview/')) {
    void serveMediaPreview(options.host, request, response, url);
    return true;
  }
  if (!url.pathname.startsWith('/plugin-surface/')) {
    return false;
  }
  void servePluginSurface(options.host, request, response, url);
  return true;
}

/**
 * 这次请求是不是在兑引导凭据；是就当场答完，返回 `true`。
 *
 * **没有账本时一律返回 `false`**，也就是让它落回 401 那道闸。占着一条自己答不出来的路
 * 只会让客户端读到一句与真相无关的失败：这个宿主上根本没有引导凭据这回事
 * （命令行、用例、开发服都走长期令牌），说"你这份凭据不对"是编的。
 *
 * 判 `undefined` 而不是判 `options.bootstrap` 在不在，是因为账本要等端口绑定完才造得
 * 出来（见 `ListenOptions.bootstrap`）：那段窗口里取值函数在、账本还没有，
 * 而那一刻盘上也还没有任何记录，客户端根本走不到这里。
 */
function serveBootstrap(
  book: BootstrapBook | undefined,
  liveClients: () => number,
  request: IncomingMessage,
  response: ServerResponse,
  url: URL,
): boolean {
  if (book === undefined) {
    return false;
  }
  const route = routeBootstrap(request.method, url.pathname);
  if (route === 'not-bootstrap') {
    return false;
  }
  if (route === 'method-not-allowed') {
    /*
     * **405 而不是 404**：`GET /bootstrap` 是一次真实会发生的误用（预取、手工敲、
     * 老版本客户端），回 404 只会让人以为这条路不存在，然后去查一个根本不存在的问题。
     * `Allow` 头是这一档的规定动作，客户端不必读正文就知道该换成什么。
     */
    response.writeHead(405, { Allow: BOOTSTRAP_METHOD });
    response.end();
    return true;
  }
  void answerRedeem(book, liveClients(), request, response);
  return true;
}

/**
 * 兑一次，**并且无论如何写出一次应答**。
 *
 * 从前这里是 `void book.redeem(...).then(写应答)`，两个洞：
 *
 *  1. `redeem` reject 时**应答永远不写**——壳挂在那次 POST 上直到超时，屏幕上
 *     是一次没有任何反馈的等待，而机器上一行线索都没有。
 *  2. 那条 rejection 无人处理，Node 22 对它的反应是把整个后台服务干掉。
 *
 * 账本那一侧已经把落盘失败改走 `onError`（`enqueue()` 永不 reject），所以今天走到
 * 下面这个 `catch` 的只剩"本不该发生"的那些。**照样接住**：这条路上一次无人处理的
 * rejection 的代价是整个服务，而接住它的代价是三行。
 */
async function answerRedeem(
  book: BootstrapBook,
  liveClients: number,
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  let answer: BootstrapHttpResponse;
  try {
    /*
     * **先把真实连接数递给账本，再兑。顺序不能反。**
     *
     * 账本上那个"还有几个客户端"是 `clientOpened` / `clientClosed` 加减出来的，而
     * 减回去的唯一入口是 socket 的 `'close'`。那个事件一旦不到（`ws.ts` 那条 `'end'`
     * 监听上写着它为什么会不到），账就永远停在「有人连着」，这条路于是永远答
     * 「已被占用」——**用户关掉窗口再打开就再也进不来，除了把后台服务整个杀掉
     * 没有第二条出路**，而那句话让他去关一个根本不存在的窗口。
     *
     * 这里是这条兜底**唯一**的接线点，而它落在 `listen.ts` 而不是组合根，是为了
     * 测得出来：`main.ts` 与用例走的是同一个 `startListening`。
     */
    await book.reconcile(liveClients);
    answer = bootstrapHttpResponse(await book.redeem(presentedCredential(request)));
  } catch (error: unknown) {
    process.stderr.write(`[topos-host] 签发接入凭证失败：${String(error)}\n`);
    answer = bootstrapUnavailableResponse();
  }
  try {
    response.writeHead(answer.status, answer.headers);
    response.end(answer.body);
  } catch (error: unknown) {
    // 对端已经走了（或这次应答已经写过）。这条连接没用了，但服务照常。
    process.stderr.write(`[topos-host] 接入凭证的应答没能写出去：${String(error)}\n`);
  }
}

/**
 * 一条客户端连接此刻还算不算数。
 *
 * **两条都是从 socket 对象上当场读出来的属性，不是任何一次事件的结果。**
 * `destroyed` 是已经收场了，`readable` 是"还能不能再读到东西"——对端一发 FIN，
 * Node 走完 `'end'` 之后就把它落成 `false`。判据落在这两条上，等于**不依赖
 * `'close'` 送不送得到**：本轮那条缺陷的形态恰恰是 EOF 到了、`'close'` 永远不来。
 *
 * ## 为什么它是导出的
 *
 * `clients` 那个集合是靠 socket 的 `'close'` 清理的——**与出事的那条路同一个事件**。
 * 事件不到，集合里就永远躺着一条早已断掉的连接，而这个函数是那一刻**唯一**说得出
 * 真话的东西。也就是说它只在"`'close'` 没送到"时才承重，而那个局面从监听面外部
 * 造不出来（源头修好之后事件每次都到）：一条黑盒用例把这里改成恒真也不会红
 * ——变异检验实测如此。判据因此挪到它自己这一层，用例直接拿一条对端已经走掉的
 * 真 socket 问它。**导出是为了让这条判据杀得死，不是为了给别人调用。**
 */
export function stillConnected(socket: Duplex): boolean {
  return !socket.destroyed && socket.readable;
}

interface WrapOptions {
  readonly server: Server;
  readonly token: string;
  readonly bound: AddressInfo;
  readonly sockets: Set<Duplex>;
  readonly clients: Set<Duplex>;
  readonly liveClients: () => number;
  readonly tickets: TicketBook;
}

function wrap(options: WrapOptions): ListeningHost {
  const { server, token, bound, sockets, clients, tickets } = options;
  return {
    token,
    port: bound.port,
    address: bound.address,
    controlUrl: `ws://127.0.0.1:${bound.port}/control`,
    agentUrl: `ws://127.0.0.1:${bound.port}/agent`,
    mintTicket: () => tickets.mint(),
    liveClients: options.liveClients,
    close: () =>
      new Promise((resolve, reject) => {
        for (const socket of sockets) {
          socket.destroy();
        }
        sockets.clear();
        clients.clear();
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
  // 连接断开即中止：在途 plugin.call 的 control 据此停下有界等待，不在没人收结果的连接上空等。
  const disconnected = new AbortController();
  registerStorageProtectionConnection(host, disconnected.signal);
  socket.once('close', () => {
    disconnected.abort(new Error('控制面连接已断开'));
  });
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
      const response = await dispatchControl(host, raw, disconnected.signal);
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

function attachDesktopEvents(host: ToposHost, socket: Duplex): void {
  /*
   * 快照、登记监听器、发快照之间没有 await，Node 的同一事件循环保证这三步不可穿插。
   * 因而客户端收到的第一条是严格基线，后面每一条都是发生在基线之后的增量。
   */
  const snapshot = desktopSnapshotOf(host);
  const box: { socket?: WsSocket } = {};
  const stop = host.onEnvelope((envelope) => {
    box.socket?.send(JSON.stringify(envelope));
  });
  box.socket = attachWs(
    socket,
    () => undefined,
    (error) => {
      process.stderr.write(`[topos-host] 桌面通知通道处理失败：${String(error)}\n`);
    },
  );
  box.socket.send(JSON.stringify(snapshot));
  socket.on('close', stop);
}

function attachAgent(host: ToposHost, socket: Duplex): void {
  const box: { socket?: WsSocket } = {};
  const listener = (envelope: ReturnType<typeof parseEnvelope>): void => {
    box.socket?.send(JSON.stringify(envelope));
  };
  const stop = host.onEnvelope(listener);
  const topics = createPluginTopicSession(host, (frame) => {
    box.socket?.send(JSON.stringify(frame));
  });
  box.socket = attachWs(
    socket,
    async (text) => {
      let raw: unknown;
      try {
        raw = JSON.parse(text);
      } catch {
        return;
      }
      if (topics.handle(raw)) {
        return;
      }
      const envelope = parseEnvelope(raw);
      if (envelope.type === 'attach') {
        // 先补重启前的日志前缀，再接本进程的内存帧后缀；反过来会让旧消息落到末尾。
        await host.replayHistory(listener, envelope.sessionId);
        host.attach(listener, envelope.sessionId, envelope.fromSeq ?? 0);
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
  socket.on('close', () => {
    stop();
    void topics.close().catch((error: unknown) => {
      process.stderr.write(`[agent] 关闭插件主题订阅失败：${String(error)}\n`);
    });
  });
}

export function boundAddresses(server: Server): readonly string[] {
  const address = server.address();
  if (address === null || typeof address === 'string') {
    return [];
  }
  return [address.address];
}

/**
 * **客户端断开之后，名额必须还回去。**
 *
 * ## 这条用例守的是一次阻断级故障
 *
 * 现象：打开桌面端 → 关掉窗口 → 再打开，读到一句「后台服务当前已有一个客户端在连接」，
 * 而那一刻**一条连接都没有**。除了把后台服务整个杀掉，用户没有第二条出路。
 *
 * 根因是"事件没到"，不是"到了没生效"：`http.Server` 交给 `'upgrade'` 的那条 socket 是
 * **`allowHalfOpen: true`** 的（Node 自己写死的），对端一断，本侧收到 EOF、emit 一次
 * `'end'` 之后就**再也没有下文**——没人 `end()`、没人 `destroy()`，`'close'` 一次都不
 * emit。而 `book.clientClosed()` 恰恰挂在 `'close'` 上。现场是 `lsof` 里一条
 * `TCP …->… (CLOSED)`：TCP 两侧都走完了，后台服务这一侧的 fd 还开着。
 *
 * ## 为什么断开要分三种写
 *
 * 三种死法在 TCP 上是三件不同的事，而**只有 WS 关闭帧那一种当初是通的**——也就是说
 * 一条"客户端优雅关闭"的用例对这个缺陷零区分力。真正打到用户的是前两种：
 *
 *  - `end()`：对端发 FIN 就走（进程退出、页面卸载都是这个形状）。
 *  - `destroy()`：对端连招呼都不打（进程被杀、崩溃）。
 *  - 关闭帧：RFC 6455 那套握手，浏览器正常卸载页面时走这条。
 *
 * ## 判据为什么落在"盘上那份记录"而不只是账本的状态位
 *
 * 用户下一次打开应用，走的是**读盘**那条路（壳读 `daemon.json` 里的引导凭据）。
 * 只断言内存里的状态位，会漏掉"状态扳回来了、但盘上那份没补"——而那一档用户照样
 * 打不开应用。所以每条都断言到"下一个客户端真的兑得出来"。
 */
import { randomBytes } from 'node:crypto';
import { createServer, connect, type Socket } from 'node:net';

import { afterEach, describe, expect, it } from 'vitest';

import {
  BOOTSTRAP_HEADER,
  BOOTSTRAP_PATH,
  createBootstrapBook,
  type BootstrapBook,
} from '@/bootstrap-credential.js';
import { readDaemonEndpoint } from '@/daemon-endpoint.js';
import { ToposHost } from '@/host.js';
import { startListening, stillConnected, type ListeningHost } from '@/listen.js';
import { mintToken } from '@/token.js';

import { tempHome } from './support.js';

const listeners: ListeningHost[] = [];
const hosts: ToposHost[] = [];
const raw: Socket[] = [];

afterEach(async () => {
  for (const one of raw.splice(0)) {
    one.destroy();
  }
  for (const one of listeners.splice(0)) {
    await one.close();
  }
  for (const one of hosts.splice(0)) {
    one.dispose();
  }
});

/** 等一个条件成立。**不许"睡 N 毫秒然后直接断言"**（`control/rules/coding-standards.md`）。 */
async function waitFor(label: string, ready: () => boolean | Promise<boolean>): Promise<void> {
  const started = Date.now();
  while (!(await ready())) {
    if (Date.now() - started > 5_000) {
      throw new Error(`等「${label}」超时`);
    }
    await new Promise((resolve) => {
      setTimeout(resolve, 5);
    });
  }
}

interface Wired {
  readonly home: string;
  readonly listening: ListeningHost;
  readonly book: BootstrapBook;
  readonly token: string;
  /** `arm()` 铸出来的第一份。**补出来的那一份必须与它不同**，见 `redeemFromDisk`。 */
  readonly armed: string;
}

/** 按 `main.ts` 的接线顺序装一遍：取值函数先给出去，账本等端口绑定完才造得出来。 */
async function wire(): Promise<Wired> {
  const home = await tempHome();
  const host = new ToposHost({ home, homedir: home, env: {} });
  hosts.push(host);
  const token = mintToken();
  const holder: { book?: BootstrapBook } = {};
  const listening = await startListening({ host, token, bootstrap: () => holder.book });
  listeners.push(listening);
  const book = createBootstrapBook({
    home,
    address: listening.address,
    port: listening.port,
    sessionCredential: token,
  });
  holder.book = book;
  await book.arm();
  const armed = await readDaemonEndpoint(home);
  if (armed.state !== 'live') {
    throw new Error(`arm() 之后盘上那份不是可兑的：${armed.state}`);
  }
  return { home, listening, book, token, armed: armed.endpoint.bootstrap };
}

/**
 * 手工握一次 WebSocket，交出来的是**裸 socket**。
 *
 * 不用 `WebSocket` 那个类：它只给得出"优雅关闭"一种死法，而那一种恰恰是当初唯一
 * 通着的一种。要复现用户那一幕，必须能自己决定发 FIN 还是发 RST。
 */
function handshake(port: number, path: string, token: string): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket = connect(port, '127.0.0.1', () => {
      socket.write(
        [
          `GET ${path}?token=${token} HTTP/1.1`,
          'Host: 127.0.0.1',
          'Upgrade: websocket',
          'Connection: Upgrade',
          `Sec-WebSocket-Key: ${randomBytes(16).toString('base64')}`,
          'Sec-WebSocket-Version: 13',
          '',
          '',
        ].join('\r\n'),
      );
      socket.once('data', (chunk: Buffer) => {
        if (chunk.toString('latin1').startsWith('HTTP/1.1 101')) {
          resolve(socket);
          return;
        }
        reject(new Error(`握手没成：${chunk.toString('latin1').split('\r\n')[0] ?? ''}`));
      });
    });
    socket.on('error', reject);
    raw.push(socket);
  });
}

/** 一个壳连上来会开的那两条：控制面与 agent。 */
async function handshakePair(listening: ListeningHost, token: string): Promise<readonly Socket[]> {
  const control = await handshake(listening.port, '/control', token);
  const agent = await handshake(listening.port, '/agent', token);
  return [control, agent];
}

/** 一个壳连上来的样子：两条连接都记上了账。 */
async function attachShell(wired: Wired): Promise<readonly Socket[]> {
  const sockets = await handshakePair(wired.listening, wired.token);
  await waitFor('两条都记上账', () => wired.book.state() === 'connected');
  return sockets;
}

/** 往兑换那条路上发一次请求。**不给凭据就一个头都不带**——壳问"权威原因"就是这么发的。 */
function redeem(listening: ListeningHost, credential?: string): Promise<Response> {
  return fetch(`http://127.0.0.1:${String(listening.port)}${BOOTSTRAP_PATH}`, {
    method: 'POST',
    ...(credential === undefined ? {} : { headers: { [BOOTSTRAP_HEADER]: credential } }),
  });
}

/**
 * 下一个客户端从盘上读得到、并且真的兑得出来的那一份。
 *
 * **等的是盘，不是内存里那个状态位**，而且等的是"补出来的那一份"，不是"任何一份"。
 *
 * 两条都踩过：`mint()` 先改内存、再排队落盘，中间隔着一次真实的文件写；而这条路上
 * 前后要写三次（`arm()` 铸一份 → 客户端连上来把它抹掉 → 全部断开补一份新的）。
 * 只等"盘上有一份可兑的"，会读到**第一次那份还没被抹掉的旧值**，兑过去当场
 * `mismatch`——一条看运气的用例，而它红的时候看起来像实现坏了。
 * 判据因此写成"与 `arm()` 那一份不同"，这也正是重铸那条裁决的原话：与上一份不同。
 */
async function redeemFromDisk(wired: Wired): Promise<Response> {
  let credential = '';
  await waitFor('盘上补上一份与上一份不同的记录', async () => {
    const read = await readDaemonEndpoint(wired.home);
    if (read.state !== 'live' || read.endpoint.bootstrap === wired.armed) {
      return false;
    }
    credential = read.endpoint.bootstrap;
    return true;
  });
  return redeem(wired.listening, credential);
}

describe('客户端断开之后名额还回去', () => {
  it.each([
    ['对端发 FIN 就走（进程退出、页面卸载）', (socket: Socket) => socket.end()],
    ['对端招呼都不打（进程被杀、崩溃）', (socket: Socket) => socket.destroy()],
    [
      '对端按 RFC 6455 发关闭帧',
      (socket: Socket) => socket.write(Buffer.from([0x88, 0x80, 0, 0, 0, 0])),
    ],
  ])('%s', async (_label, kill) => {
    const wired = await wire();
    for (const socket of await attachShell(wired)) {
      kill(socket);
    }

    await waitFor('名额还回去', () => wired.book.state() === 'armed');

    // **判据落在盘上那份记录上**：用户下一次打开应用走的是读盘那条路。
    const response = await redeemFromDisk(wired);
    expect(response.status).toBe(200);
    expect(((await response.json()) as { token: string }).token).toBe(wired.token);
  });

  it('只断开一条时名额仍然占着——另一条还连着，这不是"全部断开"', async () => {
    const wired = await wire();
    const [control] = await attachShell(wired);
    control?.end();

    await waitFor('那一条真的没了', () => wired.listening.liveClients() === 1);

    expect(wired.book.state()).toBe('connected');
    // 409 Conflict：另一个客户端占着。**这一档必须还在**，它是这条路的正常行为。
    expect((await redeem(wired.listening, 'whatever')).status).toBe(409);
  });

  it('数的是客户端连接，不是这个端口上的连接——被 401 挡下的不算', async () => {
    const wired = await wire();
    await attachShell(wired);
    const before = wired.listening.liveClients();

    await expect(handshake(wired.listening.port, '/control', 'not-the-token')).rejects.toThrow(
      /401/,
    );

    /*
     * 拿 `sockets`（这个端口上的全部连接）去数客户端，一次走错路的探测就会被算成
     * 一个客户端——而"还有客户端连着"这句话直接决定盘上留不留可兑的凭据。
     */
    expect(wired.listening.liveClients()).toBe(before);
  });
});

/**
 * **兜底那条路：名额跟着真实连接数走，不是跟着一个扳不回来的计数。**
 *
 * 账本自己那一层先测清楚它算得对。它测不了的那一半——"监听面真的把这个数递进来了"
 * ——由下面那个 describe 守着。
 */
describe('对账：名额跟着真实连接数走', () => {
  async function armed(): Promise<{ book: BootstrapBook; home: string }> {
    const home = await tempHome();
    const book = createBootstrapBook({
      home,
      address: '127.0.0.1',
      port: 1,
      sessionCredential: 'session',
    });
    await book.arm();
    return { book, home };
  }

  /** 一个客户端连上来，然后**连接没了而 `'close'` 一次都没送到**。 */
  async function leak(book: BootstrapBook): Promise<void> {
    await book.clientOpened();
    await book.clientOpened();
  }

  it('账上说有人连着、而实际一条都没有时，名额还回去', async () => {
    const { book } = await armed();
    await leak(book);
    expect(book.state()).toBe('connected');

    await book.reconcile(0);

    expect(book.state()).toBe('armed');
    expect(await book.redeem('对不上的那一份')).toEqual({ ok: false, reason: 'mismatch' });
  });

  it('真的还连着时什么都不动——对账不许把常态也一起放行', async () => {
    const { book } = await armed();
    await leak(book);

    await book.reconcile(2);

    expect(book.state()).toBe('connected');
    expect(await book.redeem('随便什么')).toEqual({ ok: false, reason: 'occupied' });
  });

  it('"兑走了却没人连上来"那一档对账不插手——它归 `redeem` 收场', async () => {
    const { book, home } = await armed();
    const read = await readDaemonEndpoint(home);
    const stolen = read.state === 'live' ? read.endpoint.bootstrap : '';
    expect(await book.redeem(stolen)).toEqual({ ok: true, sessionCredential: 'session' });

    await book.reconcile(0);

    /*
     * **对账管的是"账上说有人连着、实际没有"那条边，这一档不是它的事**：这里
     * `clientOpened()` 一次都没发生过，`connections` 就是 0，对账第一个条件就挡住了。
     *
     * 于是这一次仍然答「已被取走」——那句警报由 `redeem` 自己发出来，随后它才补一份
     * （完整取舍见 `bootstrap-credential.ts` 的 `redeem`）。**两条路各管各的一段，
     * 这条用例钉的就是对账没有越界去抢那一段。**
     */
    expect(await book.redeem(stolen)).toEqual({ ok: false, reason: 'consumed' });
  });
});

/**
 * **兑掉了、却从来没连上来——这条路不许把后台服务永久锁死。**
 *
 * ## 现场
 *
 * 一个客户端 POST `/bootstrap` 兑到了会话凭证，然后**在建 WebSocket 之前就死了**
 * （实测：开发服兑完之后撞上「Port 5173 is already in use」当场退出；桌面壳崩在启动
 * 途中、用户在启动过程里强退，都是同一个形状）。此后账本停在 `pending`：
 * 盘上那份记录没有 `bootstrap` 字段，端口上零条连接，而**任何客户端都再也进不来**，
 * 直到手工把后台服务停掉。
 *
 * ## 它与上面那条是同一个病
 *
 * `reconcile` 管的是 `connected → 无连接` 那条边。这里的状态是「已兑、但从没连上」
 * ——`clientOpened` 一次都没触发过——它**同样只有一个出口**（`clientClosed()`），
 * 而那个事件永远不会来。**一个只能靠某个可能永不到来的事件才走得出去的状态**，
 * 在这个文件里这是第二处。
 *
 * ## 判据为什么是「壳不带凭据来问」那一发
 *
 * 盘上没有 `bootstrap` 字段时壳读到的是 `Consumed`，而它在那一档**故意发一次不带
 * 凭据的请求**，为的就是"拿后台服务的权威原因"（`lib.rs` 的 `connect_once` 注释）。
 * 所以这一发就是用户那一刻真正走的路，判据必须落在它上面。
 */
describe('兑掉了却从来没连上来', () => {
  async function abandoned(): Promise<Wired> {
    const wired = await wire();
    // 兑掉——这一步成功，会话凭证真的交出去了。
    expect((await redeem(wired.listening, wired.armed)).status).toBe(200);
    // 然后就没有然后了：一条 WebSocket 都不建。
    expect(wired.listening.liveClients()).toBe(0);
    return wired;
  }

  it('壳来问权威原因时，答的是「已被取走」而不是「你没带凭证」', async () => {
    const wired = await abandoned();

    const response = await redeem(wired.listening);

    /*
     * **410 Gone（已被取走）不是 401（没带凭证）。** 两者的下一步完全不同：前者
     * 界面上会给出「重新启动后台服务」那个入口，后者只会让用户去"退出并重新打开
     * 应用"——而重开一次改变不了任何东西，那是一条死路。
     */
    expect(response.status).toBe(410);
    expect(((await response.json()) as { reason: string }).reason).toBe('consumed');
  });

  it('报过一次之后就自愈：下一个客户端连得上，不必去停后台服务', async () => {
    const wired = await abandoned();
    await redeem(wired.listening);

    /*
     * **判据落在盘上那份记录上**——用户下一次打开应用走的就是读盘那条路。
     * 补出来的那一份必须与 `arm()` 那一份不同（重铸裁决的原话）。
     */
    expect((await redeemFromDisk(wired)).status).toBe(200);
  });

  it('那一次通报必须先发生：自愈不许把它抢在前面', async () => {
    const wired = await abandoned();

    /*
     * 顺序反了就等于没修——**先补一份再答，用户拿到的会是 200**，那次失窃
     * 从此再也没有任何一处说得出来（`bootstrap-credential.ts` 文件头，裁决 2）。
     * 这一条钉的就是"报在前、补在后"。
     */
    expect((await redeem(wired.listening)).status).toBe(410);
    expect((await redeemFromDisk(wired)).status).toBe(200);
  });
});

/**
 * **"这条连接还算不算数"这条判据本身。**
 *
 * 它单独测，是因为在整条路上它只在 `'close'` 没送到时才承重——而那个局面从外面
 * 造不出来（源头修好之后事件每次都到）。变异检验实测：把它改成恒真，上面那些
 * 用例一条都不红。判据于是挪到它自己这一层，用真 socket 问它。
 */
describe('这条连接还算不算数', () => {
  /** 造一对真 socket：一端是服务器收下的，一端是客户端握着的。 */
  async function pair(): Promise<{ served: Socket; client: Socket; close: () => void }> {
    const server = createServer();
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const port = (server.address() as { port: number }).port;
    const served = new Promise<Socket>((done) => server.once('connection', done));
    const client = connect(port, '127.0.0.1');
    await new Promise<void>((done) => client.once('connect', () => done()));
    return { served: await served, client, close: () => server.close() };
  }

  it('对端还在时算数', async () => {
    const { served, client, close } = await pair();
    try {
      expect(stillConnected(served)).toBe(true);
    } finally {
      client.destroy();
      served.destroy();
      close();
    }
  });

  it('对端走了就不算数——哪怕这一侧的 socket 对象还在', async () => {
    const { served, client, close } = await pair();
    try {
      // 先让本侧真的开始读，否则 EOF 到不了流那一层。
      served.on('data', () => undefined);
      client.destroy();
      await new Promise<void>((done) => served.once('end', () => done()));

      /*
       * **这一刻 socket 对象还在、还没被销毁**，正是缺陷现场的形状：TCP 走完了，
       * 而本侧什么都不知道。判据必须在这里就说"不算数"。
       */
      expect(stillConnected(served)).toBe(false);
    } finally {
      served.destroy();
      close();
    }
  });
});

/**
 * **接线：兑换那条路真的先对一次账再答。**
 *
 * 这一条是本轮的 Wire 阶段，而它测得出来正是那次设计取舍买到的东西：兜底的接线点
 * 如果落在组合根（`main.ts` 给账本塞一个回调），**没有任何黑盒判据够得着它**
 * ——源头修好之后 `'close'` 每次都到，兜底那段永远走不到，把那一行删掉全仓不会红。
 * 本仓点过这种形态的名（`orphanJobsOf`：有实现、有用例、有导出，零调用者）。
 *
 * 落在 `listen.ts` 就够得着了：用例与 `main.ts` 走的是同一个 `startListening`，
 * 而"事件没到"这个局面在这里造得出来——账本是用例给的，把它的 `clientClosed`
 * 换成一个什么都不做的实现，看到的就是那条事件永远不到的账。
 */
describe('兑换先对一次账', () => {
  it('账上说有人连着、而实际一条都没有时，这条路不许答「已被占用」', async () => {
    const home = await tempHome();
    const host = new ToposHost({ home, homedir: home, env: {} });
    hosts.push(host);
    const token = mintToken();
    const holder: { book?: BootstrapBook } = {};
    const listening = await startListening({ host, token, bootstrap: () => holder.book });
    listeners.push(listening);
    const real = createBootstrapBook({
      home,
      address: listening.address,
      port: listening.port,
      sessionCredential: token,
    });
    /*
     * **把 `clientClosed` 掐掉，就是"`'close'` 一次都没送到"那本账。** 这不是在
     * 假设一个不会发生的事：现场就是这样，而源头修好之后从外面再也造不出来。
     */
    holder.book = { ...real, clientClosed: (): Promise<void> => Promise.resolve() };
    await real.arm();
    const sockets = await handshakePair(listening, token);
    await waitFor('两条都记上账', () => real.state() === 'connected');
    for (const socket of sockets) {
      socket.destroy();
    }
    await waitFor('连接真的没了', () => listening.liveClients() === 0);

    const response = await redeem(listening, 'not-the-credential');

    // 409 是「已被占用」。它此刻是**假话**，且它让用户去关一个不存在的窗口。
    expect(response.status).not.toBe(409);
    expect(real.state()).toBe('armed');
  });
});

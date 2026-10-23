/**
 * **一次性引导凭据那条路真的接在监听面上了。**
 *
 * `bootstrap-credential.ts` 自己那套用例只证明那本账算得对，证明不了"监听那一侧真的
 * 把这条路接上了"——而接线的两个顺序恰好是这一整套东西成不成立的全部：
 *
 *  1. **兑换路由必须排在 401 那道闸之前。** 兑换的前提就是"客户端还没有会话凭证"，
 *     排在 401 之后等于要求它先有凭证才能去换凭证——那条路上一个客户端都过不来，
 *     而现场看起来像"凭证不对"。
 *  2. **`clientOpened()` 必须排在鉴权之后。** 排在前面的话，任何人往这个端口上敲一下
 *     就能把盘上那份还没兑的凭据作废——一条谁都能踩的拒绝服务，且它与真的被抢先
 *     兑走长得一模一样（`bootstrap-credential.ts` 文件头：那次失败是这条裁决买到的
 *     全部东西，把它变成噪声等于把它买回去的东西退掉）。
 *
 * 两条都是**顺序**，而顺序写反不会有任何一处报错。所以两条各有一条用例守着。
 */
import { afterEach, describe, expect, it } from 'vitest';

import {
  BOOTSTRAP_HEADER,
  BOOTSTRAP_PATH,
  createBootstrapBook,
  type BootstrapBook,
} from '@/bootstrap-credential.js';
import { readDaemonEndpoint } from '@/daemon-endpoint.js';
import { ToposHost } from '@/host.js';
import { startListening, type ListeningHost } from '@/listen.js';
import { mintToken } from '@/token.js';

import { tempHome } from './support.js';

const listeners: ListeningHost[] = [];
const hosts: ToposHost[] = [];
const sockets: WebSocket[] = [];

afterEach(async () => {
  for (const one of sockets.splice(0)) {
    one.close();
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
}

/**
 * 按 `main.ts` 的接线顺序装一遍：**取值函数先给出去，账本等端口绑定完才造得出来**。
 *
 * 这个先后不是风格——账本要把端口写进盘上那份记录，而端口是 `startListening` 返回的。
 */
async function wire(options: { readonly armed?: boolean } = {}): Promise<Wired> {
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
  if (options.armed !== false) {
    await book.arm();
  }
  return { home, listening, book, token };
}

/** 壳读盘那一步：从端点记录里取出可兑的那一份。 */
async function credentialOnDisk(home: string): Promise<string> {
  const read = await readDaemonEndpoint(home);
  if (read.state !== 'live') {
    throw new Error(`盘上那份记录不是可兑的：${read.state}`);
  }
  return read.endpoint.bootstrap;
}

function redeem(listening: ListeningHost, credential: string | undefined): Promise<Response> {
  return fetch(`http://127.0.0.1:${String(listening.port)}${BOOTSTRAP_PATH}`, {
    method: 'POST',
    ...(credential === undefined ? {} : { headers: { [BOOTSTRAP_HEADER]: credential } }),
  });
}

/** 建一条**握着不放**的连接，返回它。 */
function open(url: string): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    sockets.push(ws);
    ws.addEventListener('open', () => {
      resolve(ws);
    });
    ws.addEventListener('error', () => {
      reject(new Error(`连不上 ${url}`));
    });
  });
}

/** 连一次，只回答"握手成不成"。 */
function connects(url: string): Promise<boolean> {
  return new Promise((resolve) => {
    const ws = new WebSocket(url);
    ws.addEventListener('open', () => {
      ws.close();
      resolve(true);
    });
    ws.addEventListener('error', () => {
      resolve(false);
    });
  });
}

describe('兑换路由排在 401 之前', () => {
  it('不带会话凭证也兑得到——兑换的前提就是"还没有凭证"', async () => {
    const wired = await wire();
    const credential = await credentialOnDisk(wired.home);

    const response = await redeem(wired.listening, credential);

    expect(response.status).toBe(200);
    expect(((await response.json()) as { token: string }).token).toBe(wired.token);
  });

  it('兑过的那一份，第二次一定失败', async () => {
    const wired = await wire();
    const credential = await credentialOnDisk(wired.home);
    await redeem(wired.listening, credential);

    const second = await redeem(wired.listening, credential);

    // 410 Gone：它在过、现在没了。与"你这份不对"（401）分得开。
    expect(second.status).toBe(410);
  });

  it('方法不对回 405，不回 401——问题在方法上，不在凭证上', async () => {
    const wired = await wire();

    const response = await fetch(
      `http://127.0.0.1:${String(wired.listening.port)}${BOOTSTRAP_PATH}`,
    );

    expect(response.status).toBe(405);
    expect(response.headers.get('allow')).toBe('POST');
  });

  it('没装账本的宿主上这条路照旧归 401 管——不占一条它答不出来的路', async () => {
    const home = await tempHome();
    const host = new ToposHost({ home, homedir: home, env: {} });
    hosts.push(host);
    const listening = await startListening({ host, token: mintToken() });
    listeners.push(listening);

    const response = await redeem(listening, 'whatever');

    expect(response.status).toBe(401);
  });
});

describe('`clientOpened` 排在鉴权之后', () => {
  it('被 401 挡下的连接不算连接——壳手里那一份仍然兑得出来', async () => {
    const wired = await wire();
    const before = await credentialOnDisk(wired.home);

    expect(await connects(`${wired.listening.controlUrl}?token=not-the-token`)).toBe(false);

    /*
     * **断言落在"壳手里那一份还兑得出来吗"上。** 两个更近的落点都没有区分力：
     *
     *  - **账本的状态位**：记账排在鉴权之前时，它会走完一整圈又回到 `armed`
     *    （`clientOpened` 记一条 → 401 当场 `destroy()` → `close` → `clientClosed` →
     *    最后一条断开于是重铸一份）。只看状态位，这一圈完全看不出来。
     *  - **盘上那份的值**：重铸是先改内存再排队落盘，读盘会读到一份还没被覆盖的旧值，
     *    于是断言变成"看这次读盘赶在写盘前面没有"——一条看运气的用例。
     *
     * 而"还兑不兑得出来"判的是内存里那本账，也就是**真正的判据**，且它就是这条裁决
     * 保护的那件事：壳读到的那一份必须还能用。换掉它 = 壳连不上，且现场与真的被抢先
     * 兑走一模一样。
     */
    expect((await redeem(wired.listening, before)).status).toBe(200);
  });

  it('鉴权通过的连接算连接——盘上那份当场作废', async () => {
    const wired = await wire();

    await open(`${wired.listening.controlUrl}?token=${wired.token}`);
    /*
     * 等的是**盘上那份**，不是内存里那个状态位：账本先在内存里翻位、再排队落盘
     * （`bootstrap-credential.ts` 的 `enqueue`），断言内存那一位等于断言了一件必然成立
     * 的事，而这条用例要证的恰恰是"落盘那一步真的发生了"。
     */
    await waitFor(
      '盘上那份作废',
      async () => (await readDaemonEndpoint(wired.home)).state === 'consumed',
    );

    expect((await readDaemonEndpoint(wired.home)).state).toBe('consumed');
  });

  it('两条连接要各记一条：只关掉其中一条不许重铸', async () => {
    const wired = await wire();
    const control = await open(`${wired.listening.controlUrl}?token=${wired.token}`);
    await open(`${wired.listening.agentUrl}?token=${wired.token}`);
    await waitFor('两条都记上', () => wired.book.state() === 'connected');

    control.close();
    // 给它一个真实的出错机会：等到那一条真的关掉了，再看状态有没有被提前翻回去。
    await waitFor('第一条关掉', () => control.readyState === WebSocket.CLOSED);

    expect(wired.book.state()).toBe('connected');
  });

  it('全部断开之后补一份新的，且与上一份不同', async () => {
    const wired = await wire();
    const before = await credentialOnDisk(wired.home);
    const control = await open(`${wired.listening.controlUrl}?token=${wired.token}`);
    await waitFor('记上这条连接', () => wired.book.state() === 'connected');

    control.close();
    // 同上：等盘上真的换成了另一份，而不是等内存里那一位翻过去。
    await waitFor('重铸落盘', async () => {
      const read = await readDaemonEndpoint(wired.home);
      return read.state === 'live' && read.endpoint.bootstrap !== before;
    });

    expect(await credentialOnDisk(wired.home)).not.toBe(before);
  });
});

/**
 * **兑换这条路无论如何都要写出一次应答。**
 *
 * 从前这里是 `void book.redeem(...).then(写应答)`，两件事一起坏：
 *
 *  1. `redeem` reject 时**应答永远不写**——壳挂在那次 POST 上直到超时，屏幕上是一次
 *     没有任何反馈的等待，而机器上一行线索都没有；
 *  2. 那条 rejection 无人处理，Node 22 对它的反应是把整个后台服务干掉。
 *
 * 账本那一侧已经把落盘失败改走 `onError`，所以今天要造出这个现场只能拿一本"炸给你看"
 * 的假账。**这不是编一个不可能的场景**：它证的是这条路上没有"答不出来就不答"这档事。
 */
describe('兑换炸了也要有一次应答', () => {
  it('账本抛出来时回 503，且带着一句说得出下一步的话', async () => {
    const home = await tempHome();
    const host = new ToposHost({ home, homedir: home, env: {} });
    hosts.push(host);
    const exploding: BootstrapBook = {
      state: () => 'armed',
      arm: async () => undefined,
      redeem: () => Promise.reject(new Error('ENOSPC: no space left on device')),
      clientOpened: async () => undefined,
      clientClosed: async () => undefined,
      reconcile: async () => undefined,
      seal: async () => undefined,
    };
    const listening = await startListening({
      host,
      token: mintToken(),
      bootstrap: () => exploding,
    });
    listeners.push(listening);

    const response = await redeem(listening, mintToken());

    const body = (await response.json()) as { reason?: string; message?: string };
    // 503 而不是 401：这不是"你这份不对"，是"此刻服务不了"，且它多半会自己好。
    expect([response.status, body.reason]).toEqual([503, 'unavailable']);
    // 那句话得说得出下一步，而且是一个**对得上真实原因**的下一步。
    expect(body.message).toContain('磁盘');
  });
});

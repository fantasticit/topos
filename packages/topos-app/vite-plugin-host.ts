import { execSync, spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import type { Connect, Plugin } from 'vite';

/* ------------------------------------------------------------------------- *
 * 开发服务器自己的两条路
 * ------------------------------------------------------------------------- */

/**
 * 发现接口与换票口的路径。**这两个字面量是从 `src/host-endpoint.ts` 抄来的，抄得有意。**
 *
 * 从前这里写的是 `import { HOST_DISCOVERY_PATH, HOST_TICKET_PATH } from './src/host-endpoint.js'`。
 * 代价实测过：Vite 用 esbuild 打包 `vite.config.ts`，**把打包图里每一个输入都记进
 * `configFileDependencies` 并逐个监听**——判据在 Vite 的 `handleHMRUpdate` 里，就是
 * `isConfig || isConfigDependency || isEnv` 这一行，三者之外的改动一律只走 HMR，
 * 三者之内的一律 `restarting server...`。于是这一条静态 import 把 `src/host-endpoint.ts`
 * ——**一个正常的前端源文件**——拖进了配置依赖图：改它一下，开发服务器整个重起。
 *
 * 摘掉之前的实测：`configFileDependencies` 是四个文件，其中两个（`src/host-endpoint.ts`
 * 与 `src/host-watch.ts`）是前端源码。摘掉之后只剩 `vite.config.ts` 与本文件，
 * 而这两个本来就该重启。
 *
 * 代价如实记：两个字面量有了第二份。**看住它的是机检**——`test/vite-plugin-host.test.ts`
 * 的「开发服务器的两条路与界面对得上」一节读 `src/host-endpoint.ts` 的源码逐字比对，
 * 对不上就红。这与本文件下方那组「宿主那一侧的名字」是同一种手法：跨边界的名字契约
 * 由用例守着，而不是由一条会带来别的后果的 import 守着。
 */
export const HOST_DISCOVERY_PATH = '/__topos-host';
/** 开发服上的换票口。Tauri 里没有这条路，那边走 `invoke`。 */
export const HOST_TICKET_PATH = '/__topos-ticket';

export interface HostHello {
  readonly port: number;
  /**
   * 控制面的会话凭证。**它的来源换过一次**：从前是宿主打在 stdout 上那一行里的长期
   * 令牌，现在是拿盘上那份一次性引导凭据兑回来的（见 {@link redeemBootstrap}）。
   * 字段没变是因为下游（换票口、发现接口）对它的处置一个字都没变。
   */
  readonly token: string;
}

/**
 * 开发服务器手里那点状态。
 *
 * 两个可选字段都**显式写上 `| undefined`**：`exactOptionalPropertyTypes` 下"可以不写"
 * 与"可以写成 undefined"是两回事，而这里两样都要——连不上时必须能把端点**清成
 * undefined**（理由见 {@link bootSidecar}），复用已有后台服务时 `child` 本来就没有。
 *
 * `retired` 从前叫 `stopping`，改名是因为它的含义变了：从"我们正要把后台服务杀掉"
 * 变成"**这一份插件实例已经退休**"。开发服务器重启一次就换一份新的插件实例，而旧的
 * 那一份还挂在事件上——退休说的是它不再管事，不是那个后台服务要没了。
 */
interface HostState {
  hello?: HostHello | undefined;
  child?: ChildProcess | undefined;
  retired: boolean;
}

/**
 * 跨重启把连接**带过去**的那一格。
 *
 * 缺省实现挂在 `globalThis` 上，这不是偷懒：Vite 重启时会重新打包配置、以新的查询串
 * 重新 import 一遍，**模块级变量拿到的是全新的一份**（插件工厂重跑、`state` 也是新的），
 * 而这一切都发生在**同一个 Node 进程**里。要跨重启活下来，就得挂在这个进程唯一那份
 * 全局对象上。用例传自己的一格，彼此不串。
 */
export interface HelloKeeper {
  read(): HostHello | undefined;
  write(hello: HostHello | undefined): void;
}

const KEPT_HELLO = Symbol.for('topos.dev-server.host-hello');

function processKeeper(): HelloKeeper {
  const store = globalThis as unknown as Record<symbol, HostHello | undefined>;
  return {
    read: () => store[KEPT_HELLO],
    write: (hello) => {
      store[KEPT_HELLO] = hello;
    },
  };
}

/** 可注入的接缝。**只有用例会传**；真货要读盘、要开端口、要跨重启活着。 */
export interface HostPluginDeps {
  readonly open?: (() => Promise<SidecarConnection>) | undefined;
  readonly keep?: HelloKeeper | undefined;
}

export function toposHostPlugin(deps: HostPluginDeps = {}): Plugin {
  const state: HostState = { retired: false };
  const open = deps.open ?? openSidecar;
  const keep = deps.keep ?? processKeeper();
  return {
    name: 'topos-host',
    apply: 'serve',
    async configureServer(server) {
      /*
       * Tauri 2 在 `beforeDevCommand` 里暴露的是 `TAURI_ENV_PLATFORM`，不是
       * `TAURI_ENV`。写错名字会让 Vite 与 Tauri 壳同时去兑换同一枚一次性
       * 引导凭据：一方连上，另一方就收到“已有一个客户端在连接”，
       * 真机表现就是主窗口长期卡在启动页。桌面开发模式由壳统一管理
       * sidecar；单独跑 `@topos/app dev` 时才由这个插件提供宿主。
       */
      if (process.env.TAURI_ENV_PLATFORM !== undefined) {
        return;
      }
      /*
       * **关掉开发服务器只让这一份插件实例退休，一个信号都不发给后台服务。**
       *
       * 从前这里是 `state.stopping = true; state.child?.kill()`，挂在 `httpServer` 的
       * `close` 上。而 `close` 最常见的触发者根本不是"开发结束了"，是**重启**：
       * Vite 每次重启开发服务器都先把 `httpServer` 关掉，然后重新求值配置、重新跑一遍
       * 插件工厂——于是自己起的那个后台服务被 `SIGTERM` 掉，新的一份插件实例再起一个。
       *
       * 更坏的是那两件事**没有先后保证**，实测拿到过完整现场：新实例读到旧后台服务
       * 那份还没被删的记录，判为"已在运行"，直接连上去、还成功换到了票据；**101 毫秒
       * 之后**旧实例的那一刀落下，那个进程没了，`/__topos-ticket` 开始 502，
       * 而复用那条路上 `state.child` 是空的，没有任何一处会把它重新拉起来。
       * 用户看到的就是"host 进程容易丢"。
       *
       * 现在这条路上**没有任何一处会终止后台服务**，于是那条竞态不是被堵住，是
       * 结构性地不存在了：它需要一个"正要杀掉后台服务"的生产者，而生产者被删掉了。
       * 论证与机检见 `test/vite-plugin-host.test.ts` 的「开发服务器重启」一节。
       *
       * 这是那条既有裁决（后台服务应当活过父进程）**成立得更彻底**，不是推翻它：
       * 单实例互斥保证同一个数据根只有一个，重启后直接复用，又快又不丢连接。
       * "怎么换上新构建的后台服务"与"退出之后它留不留着"这两问，答案在
       * {@link announceLaunch} 与 {@link announceReuse} 打给开发者的那两行里。
       *
       * `process.once('exit', kill)` 一并删掉：没有 `kill` 之后它无事可做，而它还在
       * **每次重启多挂一个监听器**（配置重新求值 → 新的插件实例 → 又一个 `once`），
       * 重启到第十一次就开始刷 MaxListenersExceededWarning。
       *
       * **它挂在开工之前，不是之后。** 挂在后面时，"连接还在轮询时这一份实例就退休了"
       * 这件事**根本表达不出来**——而那正是最需要它的那 30 秒（`open()` 的轮询上限）：
       * 开发者在这段时间里改一下 `vite.config.ts`，`httpServer` 就关了，而这一份实例
       * 对此一无所知，落地之后照旧往**跨实例共享**的 `keep` 里写，盖掉新实例那份还
       * 活着的连接。挡板写在 {@link bootSidecar} 里，而这一行是它的开关。
       */
      server.httpServer?.once('close', () => {
        state.retired = true;
      });
      /*
       * **连不上不该把开发服务器一起带走。**
       *
       * 此前这里让异常一路抛出去，于是 Vite 打一句 `error when starting dev server`
       * 就退了。而"连不上后台服务"在开发期是一种**常态**：另一个窗口正连着它
       * （`occupied`）、它正在起、或者本机压根没起过。这几种处境下界面本来就有一条
       * 明路——`/__topos-host` 返回空，`watchHostBridge` 退避重连——而把开发服务器
       * 一起杀掉等于把那条明路堵死，连页面都打不开。
       *
       * 失败的那一句已经在 {@link bootSidecar} 里落到终端上，不会被吞掉。
       */
      await bootSidecar(state, open, keep).catch(() => undefined);
      server.middlewares.use(discoveryMiddleware(() => state.hello));
      server.middlewares.use(ticketMiddleware(() => state.hello));
    },
    transformIndexHtml(html) {
      if (state.hello === undefined) {
        return html;
      }
      /*
       * **只注端口。** 从前这里还注了长期令牌，于是它躺在 HTML 源码里——
       * 页面上任何一段脚本、任何一次"查看源代码"、任何一份崩溃转储都读得到，
       * 而它是控制面的全部权限。凭证改走 `HOST_TICKET_PATH` 现要现用。
       */
      const snippet = `<script>window.__TOPOS_PORT=${state.hello.port};</script>`;
      return html.replace('<head>', `<head>${snippet}`);
    },
  };
}

export function discoveryMiddleware(
  helloOf: () => HostHello | undefined,
): Connect.NextHandleFunction {
  return (request, response, next) => {
    const url = request.url ?? '';
    if (url !== HOST_DISCOVERY_PATH && url !== `${HOST_DISCOVERY_PATH}/`) {
      next();
      return;
    }
    response.setHeader('Content-Type', 'application/json');
    const hello = helloOf();
    /*
     * **端口是公开的，令牌不是。** 这条发现接口从前把 hello 整个原样吐出去，
     * 包括令牌——那等于开发服在 `http://127.0.0.1:5173` 上无条件派发控制面全权。
     */
    response.end(JSON.stringify(hello === undefined ? {} : { port: hello.port }));
  };
}

/**
 * 开发服这一侧的换票口。**长期令牌只在这个 Node 进程里**，页面拿到的永远是票据。
 *
 * 这条路本身不设门禁，与它在 Tauri 那侧的对应物（`invoke('mint_ticket')`）同级：
 * 能敲到它的就是这一页自己。它买到的是"页面上不驻留长期凭证"，**不是**"页面里的
 * 代码拿不到控制面"——后者需要一层真的隔离，插件界面因此只走隔离的
 * 插件 Surface（`PluginSurfaceHost`），不在本页同 realm 加载。
 */
export function ticketMiddleware(helloOf: () => HostHello | undefined): Connect.NextHandleFunction {
  return (request, response, next) => {
    const url = request.url ?? '';
    if (url !== HOST_TICKET_PATH && url !== `${HOST_TICKET_PATH}/`) {
      next();
      return;
    }
    const hello = helloOf();
    if (hello === undefined) {
      response.statusCode = 503;
      response.end();
      return;
    }
    void mintTicket(hello).then(
      (ticket) => {
        response.setHeader('Content-Type', 'application/json');
        response.setHeader('Cache-Control', 'no-store');
        response.end(JSON.stringify({ ticket }));
      },
      (error: unknown) => {
        // 后台服务刚好在换票这一刻没了。**说出来**：静默 200 会让页面拿着空票去连。
        process.stderr.write(`[topos-host] 换握手票据失败：${String(error)}\n`);
        response.statusCode = 502;
        response.end();
      },
    );
  };
}

async function mintTicket(hello: HostHello): Promise<string> {
  const response = await fetch(`http://127.0.0.1:${hello.port}/ticket`, {
    headers: { 'x-topos-token': hello.token },
  });
  if (!response.ok) {
    throw new Error(`后台服务回了 ${response.status}`);
  }
  const body = (await response.json()) as { ticket?: unknown };
  if (typeof body.ticket !== 'string' || body.ticket === '') {
    throw new Error('后台服务没给出票据。');
  }
  return body.ticket;
}

/* ------------------------------------------------------------------------- *
 * 连接后台服务
 * ------------------------------------------------------------------------- */

/**
 * 读盘上那份记录的五档结论。**结构照 `@topos/host` 的 `DaemonEndpointRead`**，
 * 只留这条路用得上的字段。
 *
 * `stale` 那一档结构里**没有端口也没有凭据**，与那边同一条规矩：写记录的进程死了
 * 之后内核会收回端口，照着陈旧记录连过去，第一件事就是把凭据发给一个陌生进程。
 */
export interface EndpointRead {
  readonly state: 'missing' | 'malformed' | 'stale' | 'consumed' | 'live';
  readonly endpoint?:
    | { readonly port: number; readonly pid: number; readonly bootstrap?: string | undefined }
    | undefined;
}

/** 拉起来之后（或者压根不该拉起时）剩下的两条路。 */
export type FinalAction =
  | { readonly kind: 'reject'; readonly failure: 'missing' | 'malformed' | 'stale' }
  | { readonly kind: 'redeem'; readonly port: number; readonly credential?: string | undefined };

export type EndpointAction = FinalAction | { readonly kind: 'launch' };

/**
 * 读到这一档时该怎么走。**逐档镜像桌面壳的 `connect_once`**——同一台机器上两个客户端
 * 对同一份记录的处置必须一致，否则用户会遇到「桌面端连得上、开发服务器连不上」。
 *
 *  - `missing` / `stale`：**先按需拉起一次**。两档的共同点是"没有活着的后台服务在那儿"，
 *    而它们的文案最后一段写的是"请退出并重新打开应用"——不拉起的话，那句话就是死循环。
 *  - `malformed`：**不拉、不发请求**。这一档多半意味着版本不一致，再拉一个只会撞上互斥。
 *  - `consumed` / `live`：见 {@link finalActionForEndpoint}。
 */
export function actionForEndpoint(read: EndpointRead): EndpointAction {
  if (read.state === 'missing' || read.state === 'stale') {
    return { kind: 'launch' };
  }
  return finalActionForEndpoint(read);
}

/**
 * 已经拉起过一次之后的判定。**`missing` / `stale` 到这里就是真的失败了。**
 *
 * `consumed` 那一档**照样发一次请求，只是不带凭据**：盘上"没有凭据"同时对应
 * "被抢先兑走"与"另一个客户端正连着"两种处境，而这两句话对用户意味着完全不同的
 * 下一步，只有后台服务自己分得清。自造一份凭据送过去，只会把后者说成"凭证不对"。
 */
export function finalActionForEndpoint(read: EndpointRead): FinalAction {
  if (read.state === 'missing' || read.state === 'stale' || read.state === 'malformed') {
    return { failure: read.state, kind: 'reject' };
  }
  const endpoint = read.endpoint;
  if (endpoint === undefined) {
    // 说是够得着却没给出端口：这份记录读不下去，与"认不出"同一个处置。
    return { failure: 'malformed', kind: 'reject' };
  }
  const credential = read.state === 'live' ? endpoint.bootstrap : undefined;
  return credential === undefined
    ? { kind: 'redeem', port: endpoint.port }
    : { credential, kind: 'redeem', port: endpoint.port };
}

/** 轮询的节拍与上限。**轮询，不是"睡够 N 毫秒然后当它起来了"**——装配耗时差好几个量级。 */
export const ENDPOINT_POLL_TICK_MS = 100;
export const ENDPOINT_POLL_TIMEOUT_MS = 30_000;

export interface AwaitEndpointOptions {
  readonly read: () => Promise<EndpointRead>;
  /** 我们起的那个进程已经退出了吗；退了就给出说得清的那句话。 */
  readonly exited?: (() => string | undefined) | undefined;
  /**
   * 只认这个进程号写的记录。**自己拉起过一个的时候必须给**，理由见
   * {@link awaitReachableEndpoint} 第二段。不给（复用别人那一个时）则不比对。
   */
  readonly expectPid?: number | undefined;
  readonly now?: (() => number) | undefined;
  readonly pause?: ((ms: number) => Promise<void>) | undefined;
  readonly timeoutMs?: number | undefined;
  readonly tickMs?: number | undefined;
}

/**
 * 等到盘上那份记录**可兑、而且确实是我们等的那个进程写的**为止。
 *
 * **第一条判据是"可兑"，不是"文件在"。** 放宽成后者的后果很具体：上一次运行留下的
 * 陈旧记录里那个端口早已被内核收回，照着它连过去是把凭据发给一个陌生进程；而认不出的
 * 那一份连端口都读不出来。`consumed` 算够得着——那一档要发一次请求去问权威原因，
 * 干等到超时只会把一句说得清的话换成一句说不清的。
 *
 * **第二条判据是进程号，它挡的是单实例互斥带来的那条新竞态。** 抢不到锁的那个进程
 * 一个字节都不会写进 `<home>/daemon.json`（它在 `startDaemon` 第二步就退了），于是
 * 盘上那份是**赢家的**：文件在、格式对、pid 活着。只判"可兑"的话，这里会一路轮询
 * 成功，然后拿着**别人的**引导凭据去兑——兑得成就连上了一个我们没起也管不着的
 * 后台服务，兑不成则拿到一句与真实原因（我们压根没抢到锁）毫无关系的失败。
 *
 * 取进程号而不是"起之前先看一眼盘上有没有"，是因为后者有 TOCTOU 的口子：看的时候
 * 没有、spawn 之后别人赢了，判据照样失效。宿主往记录里写的就是它自己的进程号，
 * 而 `bin/topos-host.mjs` 不 re-exec，两个号必然相等。
 */
export async function awaitReachableEndpoint(options: AwaitEndpointOptions): Promise<EndpointRead> {
  const now = options.now ?? Date.now;
  const pause = options.pause ?? sleep;
  const deadline = now() + (options.timeoutMs ?? ENDPOINT_POLL_TIMEOUT_MS);
  for (;;) {
    const read = await options.read();
    if ((read.state === 'live' || read.state === 'consumed') && writtenByExpected(read, options)) {
      return read;
    }
    const gone = options.exited?.();
    if (gone !== undefined) {
      throw new Error(launchExitedText(gone));
    }
    if (now() >= deadline) {
      throw new Error(launchTimeoutText());
    }
    await pause(options.tickMs ?? ENDPOINT_POLL_TICK_MS);
  }
}

/** 这份记录是我们等的那个进程写的吗。**没给期待值就不比对**（复用别人那一个时是这样）。 */
function writtenByExpected(read: EndpointRead, options: AwaitEndpointOptions): boolean {
  return options.expectPid === undefined || read.endpoint?.pid === options.expectPid;
}

export interface RedeemOptions {
  readonly port: number;
  readonly bootstrapPath: string;
  readonly bootstrapHeader: string;
  readonly credential?: string | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
}

/**
 * 兑一次引导凭据，换回**本次运行的会话凭证**。
 *
 * **凭据放请求头，绝不放 query**：query 会进访问日志、进 `Referer`、进命令行历史，
 * 而这串东西进了任何一份日志就等于长期躺在盘上。方法是 `POST`——兑换是状态变更，
 * `GET` 会被预取、被重试、被缓存，而这条路上一次多余的请求就会烧掉手里那一份。
 *
 * 被拒时**原样转述后台服务给的那一句**：它已经是三段式，在这里再措辞一遍就是第二份
 * 事实，而两份事实里迟早有一份说错。只有"连都连不上"与"应答认不出"这两种它答不出来的
 * 处境才由这里自己措辞。
 */
export async function redeemBootstrap(options: RedeemOptions): Promise<string> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const headers =
    options.credential === undefined ? {} : { [options.bootstrapHeader]: options.credential };
  const url = `http://127.0.0.1:${options.port}${options.bootstrapPath}`;
  let response: Response;
  try {
    response = await fetchImpl(url, { cache: 'no-store', headers, method: 'POST' });
  } catch (cause) {
    throw new Error(transportFailureText(String(cause)));
  }
  const body = await readJson(response);
  if (!response.ok) {
    const message = body?.message;
    throw new Error(
      typeof message === 'string' && message !== ''
        ? message
        : transportFailureText(`应答无法识别（HTTP ${response.status}）`),
    );
  }
  const token = body?.token;
  if (typeof token !== 'string' || token === '') {
    // 空串会被一路带到 URL 上，服务端回 401，而界面上显示的是"连接被拒绝"——
    // 真正的原因（这一次根本没兑到凭证）在任何一层都看不见。
    throw new Error(transportFailureText(`应答里没有可用的凭证（HTTP ${response.status}）`));
  }
  return token;
}

async function readJson(response: Response): Promise<Record<string, unknown> | undefined> {
  try {
    const value: unknown = await response.json();
    return typeof value === 'object' && value !== null
      ? (value as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * 这条路上要用到的、来自 `@topos/host` 的那几样。
 *
 * 收成一个接口是为了让 {@link connectSidecar} 测得出来——真货要读盘、要开端口。
 */
export interface SidecarRuntime {
  /** 本次落在哪个数据根。**唯一的主人是宿主的 `resolveStartup`。** */
  readonly resolveHome: () => string;
  readonly readEndpoint: (home: string) => Promise<EndpointRead>;
  /** 只读那三档给用户看的那一句。另外四档的正文由后台服务在应答里给。 */
  readonly failureMessage: (failure: 'missing' | 'malformed' | 'stale') => string;
  readonly bootstrapPath: string;
  readonly bootstrapHeader: string;
}

/** 刚拉起来的那个进程，以及"它退了吗"这条问话。 */
export interface LaunchedSidecar {
  readonly child?: ChildProcess | undefined;
  /** 它的进程号。**盘上那份记录归不归它，就靠这个号**（见 {@link awaitReachableEndpoint}）。 */
  readonly pid?: number | undefined;
  readonly exited: () => string | undefined;
}

export interface SidecarConnection {
  readonly port: number;
  readonly token: string;
  /** 我们自己起的那个进程。**复用已有后台服务时没有它**，那时也不许去杀它。 */
  readonly child?: ChildProcess | undefined;
  readonly reused: boolean;
}

export interface ConnectSidecarOptions {
  readonly runtime: SidecarRuntime;
  readonly launch: () => LaunchedSidecar;
  readonly redeem: (port: number, credential: string | undefined) => Promise<string>;
  readonly log: (line: string) => void;
  readonly pause?: ((ms: number) => Promise<void>) | undefined;
}

/**
 * 起一次连接：**读记录 → 该拉就拉 → 轮询到可兑 → 兑一次凭据**。
 *
 * ## 撞上一个已经在跑的后台服务时，这里的判断是「复用，并且说出来」
 *
 * 三条理由：
 *
 *  1. **数据根不会认错。** 这里的 home 与那个后台服务的 home 出自**同一个函数、
 *     同一份 argv（空）、同一份继承下来的环境变量**（{@link loadSidecarRuntime}）。
 *     所以"它可能跑在别的数据根上"这件事不会发生：真跑在别处的话，我们连它那份记录
 *     都读不到，于是照旧拉起自己的一个。
 *  2. **和桌面壳同一套判断。** `connect_once` 读到够得着就直接连，从不多拉一个。
 *     两条路给出不同行为，用户就会遇到"桌面端连得上、开发服务器连不上"。
 *  3. **单实例互斥落地之后，不复用等于开发服务器起不来。** 那时无条件拉起的结局是
 *     子进程抢不到锁、当场退出，而桌面端或 `topos daemon start` 只要开着一个，
 *     `pnpm dev` 就再也跑不起来。
 *
 * **复用必须留一行**：那个进程可能是比当前工作区更旧的一份构建，而这件事在界面上
 * 一点痕迹都没有。静默复用是这条路上唯一真正危险的地方。
 */
export async function connectSidecar(options: ConnectSidecarOptions): Promise<SidecarConnection> {
  const { runtime } = options;
  const home = runtime.resolveHome();
  const read = (): Promise<EndpointRead> => runtime.readEndpoint(home);
  const first = await read();
  const opening = actionForEndpoint(first);

  if (opening.kind !== 'launch') {
    announceReuse(options.log, first);
    return { ...(await redeemAction(opening, options)), reused: true };
  }

  const launched = options.launch();
  const settled = await awaitReachableEndpoint({
    exited: launched.exited,
    read,
    /*
     * **只认自己那个进程写的记录。** 抢不到单实例锁的进程什么都不写，盘上那份是
     * 赢家的——不比对进程号就会一路兑到别人的凭据上去。理由完整写在
     * {@link awaitReachableEndpoint} 上。
     */
    ...(launched.pid === undefined ? {} : { expectPid: launched.pid }),
    ...(options.pause === undefined ? {} : { pause: options.pause }),
  });
  const action = finalActionForEndpoint(settled);
  announceLaunch(options.log, settled);
  return {
    ...(await redeemAction(action, options)),
    ...(launched.child === undefined ? {} : { child: launched.child }),
    reused: false,
  };
}

async function redeemAction(
  action: FinalAction,
  options: ConnectSidecarOptions,
): Promise<{ port: number; token: string }> {
  if (action.kind === 'reject') {
    throw new Error(options.runtime.failureMessage(action.failure));
  }
  return { port: action.port, token: await options.redeem(action.port, action.credential) };
}

function announceReuse(log: (line: string) => void, read: EndpointRead): void {
  const endpoint = read.endpoint;
  if (endpoint === undefined) {
    return;
  }
  /*
   * **「先停止它」从前没说是怎么停。** 这一行是"开发者改了后台服务的代码要怎么换上
   * 新的"这个问题在终端上唯一的答案，而把动作留给对方去猜，等于没有答案——尤其在
   * 开发服务器重启不再顺手把它换掉之后，猜错的代价从"慢一点"变成"一直连着旧构建"。
   */
  log(
    `[topos-host] 检测到已在运行的后台服务（进程号 ${endpoint.pid}，端口 ${endpoint.port}），` +
      '本次开发服务器直接连接它。若要改用当前工作区新构建的后台服务，' +
      '请在终端中执行 topos daemon stop 停止它，然后重新启动开发服务器。',
  );
}

/**
 * 自己拉起了一个。**这一行回答的是"开发服务器退出之后它留不留着"。**
 *
 * 留着——那正是 daemon 语义要的：单实例互斥保证同一个数据根只有一个，下一次
 * `pnpm dev` 直接连上它，既省掉几百毫秒的装配，也不丢正在进行的会话。因此这**不是**
 * 一处泄漏，而是一个有主人、停得掉的进程；停它的动作和上面那条一样，写在这一行里。
 *
 * （在终端里 `Ctrl-C` 是另一回事：那一下走的是前台进程组广播，后台服务与开发服务器
 * 一起收到 `SIGINT`，它自己接得住并正常收场——与 `topos daemon start` 的处境一致。）
 */
function announceLaunch(log: (line: string) => void, read: EndpointRead): void {
  const endpoint = read.endpoint;
  if (endpoint === undefined) {
    return;
  }
  log(
    `[topos-host] 已启动后台服务（进程号 ${endpoint.pid}，端口 ${endpoint.port}）。` +
      '它作为后台服务独立运行：开发服务器重启时将直接连接它，不会重新启动它。' +
      '若要停止它，请在终端中执行 topos daemon stop。',
  );
}

/* ------------------------------------------------------------------------- *
 * 真货：拉起进程、载入宿主那几样
 * ------------------------------------------------------------------------- */

/**
 * 后台服务退出之后该不该再拉一个。**这一段从前住在 `src/host-watch.ts`**——一个前端
 * 源文件，而它的唯一使用者一直是这个插件（那个文件里真正属于前端的是 `watchHostBridge`）。
 * 搬过来买到两样：它不再随前端产物打包出去，以及 `src/host-watch.ts` 不再被拖进
 * 配置依赖图（理由见 {@link HOST_DISCOVERY_PATH}）。
 *
 * **退休了就不再拉。** 判据的含义随 `retired` 一起变了：它现在说的是"这一份插件实例
 * 已经不管事了"，不是"那个后台服务正要被我们杀掉"。
 */
export function onSidecarExit(retired: () => boolean, respawn: () => void): () => void {
  return () => {
    if (retired()) {
      return;
    }
    respawn();
  };
}

/**
 * 上一份插件实例留下的那条连接还能用吗。**判据是"真换得出票据"**，不是"记着一个端口"。
 *
 * 换一张随后没人用的票是有意的代价：它与中间件待会儿要做的事**一模一样**，因此它验的
 * 正是我们关心的那件事（这枚会话凭证在那个进程上仍然作数）。票是一次性的、几十秒就过期，
 * 一次重启多铸一张，账上什么都不留。
 */
async function keptHello(keep: HelloKeeper): Promise<HostHello | undefined> {
  const hello = keep.read();
  if (hello === undefined) {
    return undefined;
  }
  try {
    await mintTicket(hello);
    return hello;
  } catch {
    // 那个进程已经不在了（或换了一个）。清掉，走完整的那条路重新连。
    keep.write(undefined);
    return undefined;
  }
}

async function bootSidecar(
  state: HostState,
  open: () => Promise<SidecarConnection>,
  keep: HelloKeeper,
): Promise<void> {
  if (state.retired) {
    return;
  }
  /*
   * **重启之后先试"把上一次的连接直接接着用"，而不是重新兑一次引导凭据。**
   *
   * 不这么做的后果实测过，而且是死路一条：引导凭据是**一次性**的，而后台服务重铸它
   * 的唯一时机是「真的有客户端连上来过、并且全部断开之后」（`bootstrap-credential.ts`
   * 的 `clientClosed`，那是一条写明了理由的裁决——不重铸就看不见"被抢先兑走"）。
   * 开发服务器第一次启动时把它兑掉了，却**从不建立 WebSocket**（建连接的是页面）。
   * 于是只要浏览器没打开过，盘上那份记录就永远停在"已被取走"，重启后再兑必然收到
   * 「本次连接请求没有附带接入凭证」——界面从此连不上，直到把后台服务整个停掉。
   *
   * 从前这条路看不见，是因为重启会**顺手把后台服务杀掉**，下一个进程重新铸一份新的。
   * 也就是说那次 churn 一直在替这条死路打掩护：把 churn 拿掉，就必须把它一并治了。
   *
   * 会话凭证在后台服务这一条命里一直作数，而开发服务器重启前后是**同一个 Node 进程**——
   * 那份凭证根本没必要重新换，接着用就是了。又快（省掉读盘、兑换、装配），又不丢连接。
   */
  const kept = await keptHello(keep);
  if (kept !== undefined) {
    state.hello = kept;
    return;
  }
  /*
   * 起不来时**必须把端点清掉**。
   *
   * 留着它的后果实测过：后台服务崩了之后重启也崩，而 `state.hello` 还是上一条
   * 已死的 port/token。刷新页面拿到的是这份死凭证，WS 连不上、bridge 造不出来，
   * 于是界面**一个请求都不发**（连 `appearance.theme-packs` 都没有），看起来像"主题
   * 功能没接线"。清掉之后 `/__topos-host` 返回空，界面走"没有宿主"那条明路。
   */
  const connected = await open().catch((error: unknown) => {
    /*
     * **清之前先看一眼自己还管不管事。**
     *
     * `open()` 里那一轮轮询上限是 30 秒，而开发者在这 30 秒里改一下 `vite.config.ts`
     * 就够了：这一份实例退休、新的一份起来、它连上并把自己那份 hello 写进
     * `keep`——**那一格是跨实例共享的**。此刻这一支的 catch 落下来，抹掉的是
     * **别人**那份还活着的 hello。
     *
     * 后果不是"少了一格缓存"：下一次重启不再走复用那条路，转而重兑盘上那份
     * **一次性**引导凭据，而它早就被兑掉了（理由完整写在上面那段注释里）——
     * 界面从此收到「本次连接请求没有附带接入凭证」，直到把后台服务整个停掉。
     *
     * 退休了就什么都不写：`state.hello` 是这一份实例自己的，新实例有自己的一份。
     */
    if (!state.retired) {
      state.hello = undefined;
      keep.write(undefined);
    }
    const detail = error instanceof Error ? error.message : String(error);
    process.stderr.write(`[topos-host] 界面将处于未连上状态。${detail}\n`);
    throw error;
  });
  // 成功那一支同理：连上的这一刻我们可能已经退休，写进去就是拿旧连接盖掉新的。
  if (state.retired) {
    return;
  }
  state.hello = { port: connected.port, token: connected.token };
  keep.write(state.hello);
  state.child = connected.child;
  /*
   * **只有自己起的那个才由这里看着。** 复用别人那一个时 `child` 是空的，那个进程也
   * 轮不到我们管——这一条从前就是这样，现在多了一种"空"的来路：开发服务器重启之后
   * 走的是上面那条带过来的路，新的这份实例同样没有句柄。
   *
   * **已知欠账**：因此重启过一次之后，后台服务若自己崩了，不会有人把它重新拉起来；
   * 页面那侧的退避重连会一直试，下一次重启开发服务器则会重新连上。这不是这一刀带来的
   * 新洞（复用那条路上从来就没有过看护），但它现在覆盖的情形更多了，如实记在这里。
   */
  connected.child?.on(
    'exit',
    onSidecarExit(
      () => state.retired,
      () => {
        void bootSidecar(state, open, keep).catch(() => undefined);
      },
    ),
  );
}

async function openSidecar(): Promise<SidecarConnection> {
  const appRoot = path.dirname(fileURLToPath(import.meta.url));
  const hostRoot = path.resolve(appRoot, '../topos-host');
  ensureBuilt(hostRoot);
  const runtime = await loadSidecarRuntime(hostRoot);
  return connectSidecar({
    launch: () => launchSidecar(hostRoot),
    log: (line) => process.stderr.write(`${line}\n`),
    redeem: (port, credential) =>
      redeemBootstrap({
        bootstrapHeader: runtime.bootstrapHeader,
        bootstrapPath: runtime.bootstrapPath,
        port,
        ...(credential === undefined ? {} : { credential }),
      }),
    runtime,
  });
}

function launchSidecar(hostRoot: string): LaunchedSidecar {
  /*
   * **不传数据根**。
   *
   * 它只有一处主人：`@topos/host` 的 `resolveStartup`
   * （`--home` > `TOPOS_HOME` > 引导文件 `~/.topos/home.json` > 内置默认）。
   * 这里曾经自己拼过一份默认值再用 `--home` 传下去——那让它成了优先级最高的那一档，
   * **把引导文件整层压掉**：用户用 `topos init` 把数据根设在别处，命令行看得见三个
   * 会话，桌面端打开却是"任务 (0)"。
   *
   * 子进程默认继承 `process.env`，所以什么都不传恰恰是对的：`TOPOS_HOME` 照样
   * 传得下去，而引导文件那一层也活了过来。**而"我们该去哪读它写的记录"这个问题，
   * 答案同样来自那一处主人**（{@link loadSidecarRuntime}），不在这里另算一份。
   */
  const child = spawn(process.execPath, [path.join(hostRoot, 'bin/topos-host.mjs')], {
    cwd: hostRoot,
    /*
     * **stdout 与 stderr 都直通终端。** 就绪通知与排障输出现在都走 stderr
     * （宿主的 `daemonReadyLine`），接成管子就得在它的整个寿命里一直读，
     * 否则写满之后它会阻塞在一次写上。开发期直通终端既没有那个风险，
     * 又让"它到底起到哪一步了"看得见。
     */
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  let gone: string | undefined;
  child.once('exit', (code, signal) => {
    gone = signal === null ? `退出码 ${String(code)}` : `被信号 ${signal} 终止`;
  });
  child.once('error', (error) => {
    gone = error.message;
  });
  return { child, exited: () => gone, ...(child.pid === undefined ? {} : { pid: child.pid }) };
}

/**
 * 把 `@topos/host` 那三样按**文件路径**载进来。
 *
 * ## 为什么不是 `import '@topos/host/...'`
 *
 * 这四个名字（`resolveStartup` / `readDaemonEndpoint` / `bootstrapFailureMessage` 与
 * 兑换那条路的两个字面量）**一个都不在那个包的转出面上**——它的 `exports` 只有 `.`
 * 与 `./package.json`。写成包内深路径，Node 会当场回 `ERR_PACKAGE_PATH_NOT_EXPORTED`。
 *
 * 按文件路径（`file:` URL）拿则绕开 `exports` 表，这是 Node 明确支持的形态。
 * **这条路只在开发服务器里存在**：这个插件 `apply: 'serve'`，只在本仓工作区里跑，
 * 而 `@topos/app` 装出去的包只含 `dist`——它一个字节都不进产物。也就是说这**不是**
 * 一条生产路径，`ERR_PACKAGE_PATH_NOT_EXPORTED` 那个风险在这里不成立。
 *
 * 代价如实记：那边改个名字，这里在 `pnpm dev` 真跑起来之前不会有任何一处报错——
 * **上一次就是这么坏的**。两道拦：这里逐个名字校验并给出说得出下一步的那句话，
 * 以及 `test/vite-plugin-host.test.ts` 里那组读宿主源码的契约用例。
 */
/**
 * 这条路要 import 的那三个文件。**探针与真正的 import 共用这一张表**
 * （{@link ensureBuilt} 与 {@link loadSidecarRuntime} 各读它一次）。
 *
 * 共用不是为了少写字：探针此前只探 `dist/main.js`，覆盖率三分之一——
 * {@link importable} 那条注释花两小时换来的事故（半成品产物、文件全在、`existsSync`
 * 全过、import 期抛 `SyntaxError`）只要落在另外两个文件上，探针就照样放行、不重建，
 * 而抛出来的那句 `SyntaxError` 一个字都不在 {@link missingExportText} 那三句可行动的
 * 话里。两处各列一份的话，这种漏探会随着"再加一个入口"再犯一次，且不会有一处报错。
 */
export const SIDECAR_ENTRIES = [
  'dist/main.js',
  'dist/daemon-endpoint.js',
  'dist/bootstrap-credential.js',
] as const;

/**
 * 一个宿主产物的 `file:` URL，**带上这一次的缓存键**。
 *
 * 本文件的核心前提是「Vite 重启前后是同一个 Node 进程」（跨重启带连接那一格就挂在
 * `globalThis` 上）。同一个进程意味着 ESM 的模块缓存也活着：开发者重建了
 * `@topos/host` 再重启开发服务器，不带缓存键的话这里 import 回来的仍是**旧模块对象**
 * ——`resolveStartup` 与 `readDaemonEndpoint` 是上一份构建里的那两份。
 *
 * **而这正是排障时的处境**：改了宿主、重建、重启，然后对着一个没变的行为发呆。
 * 查询串是 Node 认的模块缓存键，换一个就重新求值一次。
 *
 * 代价如实记：每次重启多解析三个模块（几毫秒），旧的那三份留在缓存里不回收。
 * 一个开发服务器的寿命里重启几十次，量级可以忽略。
 */
export function sidecarModuleUrl(hostRoot: string, entry: string, stamp: number): string {
  return `${pathToFileURL(path.join(hostRoot, entry)).href}?v=${stamp}`;
}

async function loadSidecarRuntime(hostRoot: string): Promise<SidecarRuntime> {
  const stamp = Date.now();
  const loaded = await Promise.all(
    SIDECAR_ENTRIES.map(
      (entry) =>
        import(sidecarModuleUrl(hostRoot, entry, stamp)) as Promise<Record<string, unknown>>,
    ),
  );
  const [main, endpoint, credential] = [loaded[0] ?? {}, loaded[1] ?? {}, loaded[2] ?? {}];
  const resolveStartup = fn(main, 'resolveStartup') as (
    argv: readonly string[],
    env: NodeJS.ProcessEnv,
  ) => { home: string };
  const readDaemonEndpoint = fn(endpoint, 'readDaemonEndpoint') as (
    home: string,
  ) => Promise<EndpointRead>;
  const failureMessage = fn(credential, 'bootstrapFailureMessage') as (one: string) => string;
  return {
    bootstrapHeader: text(credential, 'BOOTSTRAP_HEADER'),
    bootstrapPath: text(credential, 'BOOTSTRAP_PATH'),
    failureMessage,
    readEndpoint: readDaemonEndpoint,
    /*
     * **argv 传空、env 传本进程的那一份**——与子进程看到的一字不差：
     * `bin/topos-host.mjs` 把 `process.argv.slice(2)` 交给宿主，而我们起它时不带任何
     * 参数；环境变量是继承下来的同一份。同一个函数、同一份输入，两边不可能算出
     * 两个数据根。
     */
    resolveHome: () => resolveStartup([], process.env).home,
  };
}

function fn(module: Record<string, unknown>, name: string): unknown {
  const value = module[name];
  if (typeof value !== 'function') {
    throw new Error(missingExportText(name));
  }
  return value;
}

function text(module: Record<string, unknown>, name: string): string {
  const value = module[name];
  if (typeof value !== 'string' || value === '') {
    throw new Error(missingExportText(name));
  }
  return value;
}

/* ------------------------------------------------------------------------- *
 * 面向使用者的那几句
 * ------------------------------------------------------------------------- */

/**
 * 起起来了、又退了。**它不在后台服务给得出的七档里**——那七档说的是"连不上一个
 * 存在的后台服务"，而这里是"我们试着把它起起来，它自己退了"。
 *
 * **第二段刻意把话指回终端**：后台服务的 stderr 是直通的（见 {@link launchSidecar}），
 * 它退出前把自己那句三段式打在上面了，其中最常见的一种就是"本机已经有一个在用同一个
 * 数据目录"。在这里另写一句猜测，等于用一句和真实原因无关的话把那句真的盖掉——
 * 被替掉的「等待宿主 hello 超时」正是那样一句。
 */
function launchExitedText(detail: string): string {
  return (
    `开发服务器无法启动后台服务：本次启动的后台服务已经退出（${detail}）。` +
    '它在退出前已把原因打印在上方终端输出中，常见的一种是本机已有另一个后台服务正在使用同一个数据目录。' +
    '请按上方输出中的提示处理后，重新启动开发服务器。'
  );
}

/** 没退，也没写出记录。三段式，最后一段必须是此刻真执行得了的动作。 */
function launchTimeoutText(): string {
  return (
    '开发服务器无法连接到后台服务：本次启动的后台服务在等待时间内没有写出连接信息。' +
    '后台服务负责执行会话与后台作业，没有它界面无法处理任何任务。' +
    '请查看上方终端输出确认它的启动进度，然后重新启动开发服务器。'
  );
}

/** 连接过程中的传输失败。同样不在那七档里，所以这里自己措辞。 */
function transportFailureText(detail: string): string {
  return (
    `开发服务器无法连接到后台服务：本次连接请求没有得到应答（${detail}）。` +
    '后台服务可能正在启动或已经停止。' +
    '请重新启动开发服务器；若仍未恢复，请在终端中执行 topos daemon status 查看它的状态。'
  );
}

function missingExportText(name: string): string {
  return (
    `开发服务器无法连接到后台服务：后台服务的本地构建里缺少 ${name}。` +
    '这说明当前工作区的构建产物已经过期，或后台服务改动后未重新构建。' +
    '请在仓库根目录执行 pnpm -F @topos/host build 后重新启动开发服务器。'
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function ensureBuilt(hostRoot: string): void {
  if (SIDECAR_ENTRIES.every((entry) => importable(path.join(hostRoot, entry)))) {
    return;
  }
  const repoRoot = path.resolve(hostRoot, '../..');
  execSync('pnpm -F @topos/core build && pnpm -F @topos/host build', {
    cwd: repoRoot,
    stdio: 'inherit',
  });
}

/**
 * 判据是"**能不能真被 import**"，不是"文件在不在"。
 *
 * 花了两小时的实测事故：`packages/topos-core/dist/node/deploy.js` 是某次改名改到
 * 一半时编出来的，从 `../tools/registry.js` 再导出一个那边已经没有的名字。文件全在，
 * `existsSync` 全过，而后台服务每次起都崩在 import 期：
 *
 *     SyntaxError: The requested module '../tools/registry.js'
 *       does not provide an export named 'COMMAND_TOOL_NAMES'
 *
 * 后果不是"报个错"，而是界面上**任何写操作静默失败**——传了主题图，界面立刻生效，
 * 刷新之后全没了。多包工作区里这类半成品产物是常态（一个包在编、另一个引它）。
 *
 * 那三个入口都只导出、没有顶层副作用，所以探一次 import 就是几百毫秒的事。
 * **这一条现在还多买到一样东西**：{@link loadSidecarRuntime} 会把同一份产物真的
 * import 进这个进程，探针先替它把"半成品产物"那一档挡在外面——**前提是探的是它真
 * 会 import 的那几个**，见 {@link SIDECAR_ENTRIES}。
 */
function importable(entry: string): boolean {
  if (!existsSync(entry)) {
    return false;
  }
  const probe = spawnSync(
    process.execPath,
    ['--input-type=module', '-e', `await import(${JSON.stringify(pathToFileURL(entry).href)});`],
    { stdio: 'pipe' },
  );
  if (probe.status === 0) {
    return true;
  }
  process.stderr.write(`[topos-host] ${entry} 起不来，重新构建：\n${String(probe.stderr)}\n`);
  return false;
}

/**
 * **一次性引导凭据**：盘上那串东西，以及把它兑成会话凭证的那一次握手。
 *
 * ## 它替掉了什么
 *
 * 壳 spawn sidecar 的年代，端口与令牌走 child 的 stdout，一个字节都不碰盘。后台服务化
 * 之后壳不再 spawn 它，端口与凭证**只能落盘**（`daemon-endpoint.ts`）。而
 * `CREDENTIAL_FILES` 只挡 `Read` / `Grep` / `Glob`——模型的 `Bash` 一句
 * `cat <home>/daemon.json` 照样读得到；0600 挡的是**别的用户**，不是同一个用户下的
 * 受限进程。盘上那串若是控制面的长期令牌，读到它的人就拿到了控制面的全部方法，其中
 * 包括 `plugin.kernel.approve`——**模型于是握着它自己那道授信闸的钥匙**，而那道闸存在的
 * 全部理由就是防"模型给自己装插件"。
 *
 * 于是盘上换成这里签出的引导凭据：**兑一次换成会话凭证，兑掉即失效。**
 *
 * ## 它买到的是什么，没买到的是什么——这一段不许含糊
 *
 * **没买到的**：这**堵不死**那个洞。模型仍然可以抢先兑走，兑走之后它拿到的会话凭证
 * 与从前那把长期令牌**权限一字不差**。想真的挡住它，需要的是一条模型够不着的通道
 * （系统钥匙串、带对端身份的 Unix 域套接字），本轮**没有做**。
 *
 * **买到的**：兑换是**一次性**的，因此抢先兑走会把壳的那一份烧掉——壳当场连不上，
 * 用户看得见。这把**静默的完全沦陷降级成一次说得出原因的失败**。在一个没有任何吊销
 * 通道的系统里，可发现比不可发现值钱得多。把这一条写在这里，是为了挡住将来那句
 * 「引导凭据管着呢」——它不管那个。
 *
 * ## 完整时序
 *
 * ```text
 *   后台服务起来 → arm()      盘上：有凭据（armed）
 *   壳读盘、POST /bootstrap   盘上：没有凭据（pending）  壳手里：会话凭证
 *   壳建立连接 clientOpened   盘上：没有凭据（connected）
 *   壳全部断开 clientClosed   盘上：有新凭据（armed）——与上一份不同
 * ```
 *
 * 三条关键裁决，理由都在下面各自的方法上：
 *
 *  1. **兑换是一次性的，不是幂等的。** 兑过的那一份，第二次一定失败。
 *  2. **没有一个状态是只靠某个可能永不到来的事件才走得出去的。** 这条是后来加的，
 *     而它是被两次同形的死锁逼出来的——两次都是"事件不来，状态就永远停在那里，
 *     用户除了把后台服务整个杀掉没有第二条出路"：
 *
 *       - `connected` 只靠 socket 的 `'close'` 出去，而升级过的连接根本不 emit 它
 *         （`ws.ts` 那条 `'end'` 监听）→ 由 `reconcile()` 兜底；
 *       - 「已兑、但从没连上」只靠 `clientClosed()` 出去，而那一档 `clientOpened()`
 *         一次都没发生过 → 由 `redeem()` 自己**先报一次警、再补一份**收场。
 *
 *     重铸因此分两条路：**连上来过再全部断开的，直接补**（用户一次失败都不必看到）；
 *     **兑走了却从没连上的，先让这一次失败、再补**（那次失败就是警报本身）。
 *  3. **判据在内存里，盘上那份只是副本。** 自己往文件里塞一份凭据是兑不过去的。
 *
 * ## 残留风险（本轮没解决的，逐条写清）
 *
 *  - **刻意的窃取者能把警报消耗在自己身上**。兑走之后再自己发一次兑换请求，那次
 *    「已被取走」就报给了它自己，而盘上已经补好一份，用户下一次打开应用一切正常。
 *    这是裁决 2 让出去的东西，完整的取舍写在 `redeem` 里。顺手拿走、拿完不管的那种
 *    照旧会被抓到。
 *
 *  - **armed 那段窗口是真的暴露**。后台服务在后台空转、没有客户端连着时，盘上就躺着
 *    一份可兑的凭据——而定时任务里的模型运行恰好发生在这种时刻。它只是"拿走会被发现"，
 *    不是"拿不走"。
 *  - **壳手里已经有会话凭证时，抢先兑走看不出来**。会话凭证是本次运行那一把，兑给
 *    谁都是同一串；壳掉线重连用的是自己手里那份，不会再兑一次，于是那次窃取不会撞上
 *    任何一次失败。
 *  - **本版本一次只服务一个客户端**。第二个客户端会拿到「已被占用」。要支持多客户端，
 *    正确的做法是让**已连接的客户端**去请求为新客户端签发一份（一条要凭证的 RPC），
 *    而不是在盘上长期留着一份谁都能拿的凭据。
 */
import type { IncomingHttpHeaders } from 'node:http';

import { writeDaemonEndpoint } from './daemon-endpoint.js';
import type { LauncherIdentity } from './launcher-identity.js';
import { mintToken, tokensEqual } from './token.js';
import { BRAND_NAME } from './brand.js';

/** 兑换被拒的四种原因。**四种要分得开**——它们对用户意味着完全不同的下一步。 */
export type BootstrapDenial = 'absent' | 'consumed' | 'mismatch' | 'occupied';

/**
 * 客户端连不上后台服务的全部形态：读盘那三档 + 兑换被拒那四档 + 兑换本身出岔子。
 *
 * **`unavailable` 是第八档，而且它不是"被拒"**：兑换这条路自己炸了（把凭据落盘时
 * `EACCES` / 盘满 / `EIO`），谁都没有做错什么。它必须与四档拒绝分得开——那四档
 * 里没有一档的下一步是"腾出磁盘空间"。
 */
export type BootstrapFailure = BootstrapDenial | 'malformed' | 'missing' | 'stale' | 'unavailable';

export type RedeemOutcome =
  | { readonly ok: false; readonly reason: BootstrapDenial }
  | { readonly ok: true; readonly sessionCredential: string };

/**
 * 账本此刻的状态。
 *
 *  - `armed`：盘上有一份可兑的凭据。
 *  - `pending`：兑走了（或者还没铸过），等兑换者连上来。**这一档不会自己变回 armed。**
 *  - `connected`：至少一条客户端连接在，盘上不留凭据。
 */
export type BootstrapState = 'armed' | 'connected' | 'pending';

export interface BootstrapBookOptions {
  /** 数据根。记录落在它下面（`daemon-endpoint.ts` 定死了文件名）。 */
  readonly home: string;
  /** 控制面绑的地址。只可能是回环。 */
  readonly address: string;
  readonly port: number;
  /** 写这份记录的进程。不给就是本进程。 */
  readonly pid?: number | undefined;
  /**
   * 兑换成功交出去的**会话凭证**。
   *
   * 它就是本次运行的控制面令牌（`main.ts` 的 `mintToken()`）——**兑走它的人拿到的是
   * 控制面的全部权限**。这里刻意不自己铸一把：换成"每次兑换铸一把新的"要让
   * `listen.ts` 改成认一整个集合，而在没有吊销通道的前提下那不多买到任何东西。
   */
  readonly sessionCredential: string;
  /**
   * **落盘出岔子的出口。**
   *
   * 这一格不是可选的锦上添花，它是本账本**唯一**说得出"记录没写下去"的地方——
   * 而这三个方法的调用点全是 `void book.xxx()`：`listen.ts` 的 `'upgrade'` 回调、
   * 一条 socket 的 `'close'` 监听器。它们没有一个接得住 rejection，
   * 而 Node 22 对无人处理的 rejection 的缺省反应是**打堆栈加退出进程**。
   *
   * 也就是说：用户磁盘写满 → 关掉应用窗口 → socket `close` → `clientClosed()` →
   * 落盘 `ENOSPC` → **后台服务当场死掉**。而"关掉应用之后定时任务继续跑"正是
   * 这一整块存在的理由。
   *
   * 于是 `enqueue()` 交出去的那个 promise **永不 reject**，失败一律从这里出去。
   * 形态照抄 `HeartbeatOptions.onError` 与 `RotatingLogOptions.onError`
   * ——本仓已经有两份同样的东西，不发明第三种。
   *
   * 不给即**没有落点**：命令行与用例这条路上本来就没有引导凭据这回事。
   */
  readonly onError?: ((error: unknown) => void) | undefined;
  /**
   * **起这个后台服务的那份入口**，原样记进盘上那份记录（`DaemonEndpoint.launcher`）。
   *
   * 壳靠它判"跑着的这个是不是我这一版"：壳退出时后台服务刻意活下来，而它此前会复用
   * 任何一个够得着的实例——用户换了新包，界面连的仍是旧后台服务。
   *
   * **由调用方观测好了传进来**，这一层不去读 `process.argv`：那样这本账就再也测不出
   * "记录里到底写了什么"，而它正是壳唯一的判据。不给即这一栏缺席，壳那边维持原样。
   */
  readonly launcher?: LauncherIdentity | undefined;
}

export interface BootstrapBook {
  /** 此刻的状态。排障与用例用；接线不需要读它。 */
  state(): BootstrapState;
  /** 铸一份引导凭据并落盘。**已经有一份没兑的就原样不动**（见实现处的理由）。 */
  arm(): Promise<void>;
  /** 兑换。成功返回会话凭证，失败给得出四档里的哪一档。 */
  redeem(presented: string | undefined): Promise<RedeemOutcome>;
  /** 一条客户端连接建立了。**盘上那份还没兑的凭据当场作废。** */
  clientOpened(): Promise<void>;
  /** 一条客户端连接关掉了。**最后一条关掉时补一份新的。** */
  clientClosed(): Promise<void>;
  /**
   * **告诉这本账：此刻真的还连着几条。** 账上说有人、而实际一条都没有时，以实际为准。
   *
   * ## 为什么这条方法必须存在
   *
   * `connections` 是 `clientOpened` / `clientClosed` 加减出来的，也就是说
   * **它减回去的唯一入口是 socket 的 `'close'` 事件**。那个事件不到，账就永远停在
   * 「有人连着」——而"不到"不是假想：`http.Server` 交出来的升级连接是
   * `allowHalfOpen`，对端断掉之后本侧收到 EOF 却**一次 `'close'` 都不 emit**
   * （现场与修法写在 `ws.ts` 那条 `'end'` 监听上）。它一停，用户关掉窗口再打开就读到
   * 「后台服务当前已有一个客户端在连接」，而那一刻一条连接都没有，
   * **除了把后台服务整个杀掉没有第二条出路**。
   *
   * 一个只有一个扳回来的入口的计数，本身就是这类死锁的形状。于是名额那条判据多一道
   * 兜底：不问"发生过什么事件"，问"现在还有几条读得着的连接"。
   *
   * ## 为什么参数是数字，而不是本账本自己去查
   *
   * **连接是监听面的东西，账本手里一条 socket 都没有。** 让账本持一个回调去问，
   * 等于把这条线接在组合根上（`main.ts`）——而那一行**没有任何黑盒判据测得到它**：
   * 源头修好之后 `'close'` 每次都到，兜底那段永远走不到，删掉它全仓不会红一条。
   * 本仓点过这种形态的名（`orphanJobsOf`：有实现、有用例、有导出，零调用者）。
   *
   * 改成由**调用方把数字递进来**，这条线就落在 `listen.ts` 里——而 `listen.ts` 是
   * 用例与 `main.ts` 共用的同一段代码，于是"接没接上"测得出来。
   */
  reconcile(liveConnections: number): Promise<void>;
  /**
   * **封账**：此后一份都不再铸、一个字节都不再落盘，并等在飞的那些落地。**幂等。**
   *
   * ## 它挡的是收场时那次重铸
   *
   * 收场走 `listening.close()`，那一步 `socket.destroy()` 是**同步发起**的，而
   * `'close'` 事件**异步 emit**。于是 `clientClosed()` 会在关监听之后才被调到，
   * `mint()` 往盘上写一份**崭新的、可兑的**引导凭据——而它与
   * `removeDaemonEndpoint()` 抢同一个文件名，落在后面的那一次赢。
   *
   * 实测：壳连着时 `daemon.stop()` 之后，`readDaemonEndpoint()` 读回 **`live`**。
   * 也就是说盘上躺着一份可兑的凭据，指向一个**已经关掉的端口**。用户下一次打开应用
   * 照着它连过去必然失败，而失败的措辞（"连接信息是上一次运行留下的"）与真实原因
   * 对不上；更糟的是"兑掉即失效、且不重铸"这条裁决买到的那次真警报，被一份收场时
   * 凭空补出来的凭据抵消掉了。
   *
   * 封账排在关监听**之前**（`main.ts` 的 `stop()`），于是那些迟到的 `'close'` 落到
   * 一本已经封了的账上：什么都不做。
   */
  seal(): Promise<void>;
}

/** 兑换那条路。 */
export const BOOTSTRAP_PATH = '/bootstrap';

/**
 * 兑换只认这个方法。**兑换是状态变更，不许走 `GET`**：`GET` 会被浏览器预取、被中间件
 * 重试、被缓存——而这条路上一次多余的请求就会烧掉用户手里那一份，现场看起来像失窃。
 */
export const BOOTSTRAP_METHOD = 'POST';

/**
 * 出示引导凭据的请求头。
 *
 * **刻意与 `x-topos-token` 分开**：那一个是会话凭证的头，两者混用会让"HTTP 面只认
 * 会话凭证"那道闸和"兑换不要求会话凭证"这条前提在同一个字段上打架。
 */
export const BOOTSTRAP_HEADER = 'x-topos-bootstrap';

export type BootstrapRoute = 'method-not-allowed' | 'not-bootstrap' | 'redeem';

export interface BootstrapHttpResponse {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
}

/**
 * 各档失败的 HTTP 状态码。**要让客户端不读正文就分得清**。
 *
 * `410`（Gone）恰好是"它在过、现在没了"，正是被取走那一档；`409`（Conflict）是
 * 另一个客户端占着；`401` 留给"你这份不对"与"你什么都没带"。全塞进 `401` 的话，
 * 客户端只能去猜正文，而正文是会随措辞改的。
 */
const DENIAL_STATUS: Readonly<Record<BootstrapDenial, number>> = {
  absent: 401,
  consumed: 410,
  mismatch: 401,
  occupied: 409,
};

/** 兑换这条路上的应答一律不许被缓存：凭据是一次性的。 */
const JSON_HEADERS: Readonly<Record<string, string>> = {
  'Cache-Control': 'no-store',
  'Content-Type': 'application/json; charset=utf-8',
};

/**
 * 给用户看的那一句。**三段式**：发生了什么 / 为什么 / 下一步。
 *
 * 措辞守 `rules/user-facing-copy.md`：一个内部标识都不许出现（`bootstrap` / `token` /
 * `daemon` 都是代码里的键），第二人称一律用「您」，且最后一段必须是他此刻真能执行的动作。
 *
 * 用户读得到的那个名字是**「接入凭证」**——刻意不叫「连接凭证」，后者已经是页面那张
 * 一次性握手票据在界面上的名字（`host-endpoint.ts`），两件事同名会让"我刚重启过怎么
 * 还说凭证不对"变成一个没人答得上来的问题。
 */
const FAILURE_MESSAGES: Readonly<Record<BootstrapFailure, string>> = {
  missing:
    '应用无法连接到后台服务：后台服务当前没有在运行，本次启动没有找到它留下的连接信息。' +
    '请退出并重新打开应用。',
  malformed:
    '应用无法连接到后台服务：后台服务留下的连接信息无法识别。' +
    '这通常是应用与后台服务版本不一致所致。请退出并重新打开应用；若仍未恢复，请更新到最新版本。',
  stale:
    '应用无法连接到后台服务：找到的连接信息是上一次运行留下的，写下它的进程已经退出。' +
    '请退出并重新打开应用。',
  absent:
    '应用无法连接到后台服务：本次连接请求没有附带接入凭证，后台服务已拒绝本次连接。' +
    '请退出并重新打开应用；若仍未恢复，请更新到最新版本。',
  mismatch:
    '应用无法连接到后台服务：本次出示的接入凭证与后台服务签发的那一份不一致。' +
    '接入凭证在后台服务每次启动时重新签发，应用手中的这一份可能来自上一次运行。' +
    '请退出并重新打开应用。',
  /*
   * **这一句是整条裁决的价值所在，但它从前把话说过头了。**
   *
   * 它出现的时刻是：后台服务确实签发过一份接入凭证，它已经被兑走，而兑走它的一方
   * 从未建立连接。**这句话从前写的是"这通常意味着本机上另有程序先一步读取了它"，
   * 而那不是实情**：同一个状态还有一种成因，且它更常见——上一次启动在"兑到凭证"与
   * "建起连接"之间中断（开发服撞上端口占用当场退出、应用崩在启动途中、用户在启动
   * 过程里强退）。把一件常见的半途失败断言成一次失窃，是这份规则明禁的那种假警报，
   * 而假警报多一条、真警报就少一分可信。
   *
   * 所以现在**两种成因都说，且不替用户判哪一种**——他比我们更清楚刚才发生过什么。
   *
   * 最后一段给两个动作，而两个都是他此刻在那个对话框上做得到的：默认那条是
   * "重新打开应用"（后台服务已经补了一份，这一条就够了，且它不打断定时任务）；
   * 怀疑是失窃时才走「重新启动后台服务」——**重启会换一把新的会话凭证，也就是真的
   * 把已经发出去的那一份作废**，那是这个入口在这一档上唯一说得通的价值。
   */
  consumed:
    '应用无法连接到后台服务：本次的接入凭证已被取走，而取走它的一方并没有建立连接。' +
    '接入凭证只能使用一次。这通常是上一次启动在连接建立之前中断所致，也可能是本机上另有程序先一步读取了它。' +
    '后台服务已重新签发一份。请退出并重新打开应用；若您怀疑是后者，请改用「重新启动后台服务」，它会同时作废已经发出去的凭证。',
  occupied:
    '应用无法连接到后台服务：后台服务当前已有一个客户端在连接，本版本一次只支持一个客户端。' +
    `请先关闭正在使用它的那个 ${BRAND_NAME} 窗口，再重试本次连接。`,
  /*
   * **这一档说的是"我们这边出事了"，不是"你的凭证不对"。**
   *
   * 走到它的成因只有一类：签发接入凭证时写不下去（磁盘满、数据目录权限被改、
   * 磁盘故障）。把它混进「凭证不一致」那一档的代价很具体——用户会去重启应用，
   * 而重启一次不会腾出一个字节的磁盘空间，于是他重启到放弃为止。
   */
  unavailable:
    '应用无法连接到后台服务：后台服务未能完成本次连接的凭证签发，通常是数据目录所在磁盘已满或不可写入。' +
    '请确认该磁盘仍有可用空间、且数据目录未被设为只读，然后重新打开应用；' +
    '若问题仍在，请在「设置 → 诊断」中查看运行环境检查结果。',
};

/** 这一档失败给用户看的那一句。 */
export function bootstrapFailureMessage(failure: BootstrapFailure): string {
  return FAILURE_MESSAGES[failure];
}

/**
 * 这次请求是不是在兑引导凭据。
 *
 * 方法不对**单独一档**而不是当成"不是这条路"：`GET /bootstrap` 是一次真实会发生的
 * 误用（预取、手工 `curl`、老版本客户端），回 405 说得出问题在哪，回 404 只会让人
 * 以为这条路不存在。
 */
export function routeBootstrap(method: string | undefined, pathname: string): BootstrapRoute {
  if (pathname !== BOOTSTRAP_PATH) {
    return 'not-bootstrap';
  }
  return method === BOOTSTRAP_METHOD ? 'redeem' : 'method-not-allowed';
}

/**
 * 对端出示的引导凭据。**只看请求头。**
 *
 * 参数里带着 `url` 不是为了读它，而是为了让"query 里那份不算"这条**测得出来**：
 * query 会进访问日志、进 `Referer`、进命令行历史，而这串东西进了任何一份日志就等于
 * 长期躺在盘上。会话凭证那一侧（`listen.ts` 的 `tokenOf`）为了兼容 WebSocket 收了
 * query，那条口子不该顺手抄到这里来。
 *
 * **同一个头出现多次一律不认**：Node 会把它们并成一串，而"到底出示的是哪一份"说不清
 * 的请求，正确处置是拒绝，不是挑一个。
 */
export function presentedCredential(request: {
  readonly headers: IncomingHttpHeaders;
  readonly url?: string | undefined;
}): string | undefined {
  const value = request.headers[BOOTSTRAP_HEADER];
  return typeof value === 'string' && value !== '' ? value : undefined;
}

/** 把兑换结果翻成一次 HTTP 应答。**失败也要带上给用户的那句话。** */
export function bootstrapHttpResponse(outcome: RedeemOutcome): BootstrapHttpResponse {
  if (outcome.ok) {
    return {
      status: 200,
      headers: JSON_HEADERS,
      body: JSON.stringify({ token: outcome.sessionCredential }),
    };
  }
  return {
    status: DENIAL_STATUS[outcome.reason],
    headers: JSON_HEADERS,
    body: JSON.stringify({
      reason: outcome.reason,
      message: bootstrapFailureMessage(outcome.reason),
    }),
  };
}

/**
 * 兑换这条路自己炸了时的那次应答。
 *
 * **必须有一次应答**：`serveBootstrap` 从前把 `response.end()` 写在 `.then` 里，
 * 于是这条路失败时**应答永远不写**，壳挂在那次 POST 上直到超时——一次"没有任何
 * 反馈的等待"，比一句说得出原因的失败难查得多。
 *
 * 503 而不是 500：这是"此刻服务不了"，且它多半会自己好（用户腾出空间之后）。
 */
export function bootstrapUnavailableResponse(): BootstrapHttpResponse {
  return {
    status: 503,
    headers: JSON_HEADERS,
    body: JSON.stringify({
      reason: 'unavailable',
      message: bootstrapFailureMessage('unavailable'),
    }),
  };
}

export function createBootstrapBook(options: BootstrapBookOptions): BootstrapBook {
  const pid = options.pid ?? process.pid;
  /**
   * **这是判据本身。** 盘上那份只是给客户端读的副本——能改那份文件的人（同一个用户
   * 下的任何进程都改得动）往里塞一份自造的凭据，兑的时候对不上这里，一样进不来。
   */
  let credential: string | undefined;
  let state: BootstrapState = 'pending';
  /** 封账了没有。**封了就一个字节都不再落盘**，理由见 `BootstrapBook.seal`。 */
  let sealed = false;
  /** 现在有几条客户端连接。**按条计数**：一个壳会同时开控制面与 agent 两条。 */
  let connections = 0;
  /**
   * 落盘串行化。两次写抢同一个名字的后果不是"坏一半"（`writeFileAtomic` 是原子替换），
   * 而是**顺序颠倒**——先发的那次写后落地，盘上于是留着一份内存里早已作废的凭据。
   */
  let writes: Promise<void> = Promise.resolve();

  async function persist(): Promise<void> {
    await writeDaemonEndpoint(options.home, {
      address: options.address,
      pid,
      port: options.port,
      ...(credential === undefined ? {} : { bootstrap: credential }),
      ...(options.launcher === undefined ? {} : { launcher: options.launcher }),
    });
  }

  /**
   * 排一次落盘。**交出去的这个 promise 永不 reject**，失败一律走 `onError`。
   *
   * 从前它返回的是 `next`——被兜住的是排队用的那条链，**炸弹原样交给了调用方**。
   * 而三个调用点（`listen.ts` 的 `clientOpened` / `clientClosed` / `redeem`）
   * 全是 `void book.xxx()`，一个都接不住：一次 `ENOSPC` 就是一个无人处理的
   * rejection，Node 22 对它的反应是把整个后台服务干掉。理由完整写在
   * `BootstrapBookOptions.onError` 上。
   *
   * **前一次写失败也要接着写**：一次 `EIO` 不该把这本账后面所有的落盘一起卡死。
   */
  function enqueue(): Promise<void> {
    if (sealed) {
      // 封账之后一份都不写：收场时那次迟到的重铸会与 `removeDaemonEndpoint()` 抢同
      // 一个文件名，而落在后面的那一次赢。
      return Promise.resolve();
    }
    const next = writes.then(persist, persist);
    writes = next.then(
      () => undefined,
      () => undefined,
    );
    return next.catch((error: unknown) => {
      options.onError?.(error);
    });
  }

  /**
   * 铸一份新的并落盘。
   *
   * **封账之后一份都不铸**，而且这道闸必须在这里、不能只留在三个调用点上：
   * `enqueue()` 封账之后是空操作，于是"只在调用点判"会留下一个内存里有凭据、
   * 盘上永远看不到它的账——收场那一刻的状态就此和盘上那份对不上。
   */
  async function mint(): Promise<void> {
    if (sealed) {
      return;
    }
    credential = mintToken();
    state = 'armed';
    await enqueue();
  }

  return Object.freeze({
    state: (): BootstrapState => state,

    /**
     * **幂等，且幂等是有理由的。**
     *
     * 每调一次就换一份的话，壳刚从盘上读走、还没来得及兑的那一份会当场作废，而它随后
     * 的兑换会被判成「已被取走」——一次自造的假警报，且它与真的被抢先兑走长得一模一样。
     * 假警报多一条，真警报就少一分可信。
     *
     * 有客户端连着时**一份都不铸**：那段时间盘上不该留可兑的东西。
     */
    async arm(): Promise<void> {
      if (sealed || state === 'connected' || credential !== undefined) {
        return;
      }
      await mint();
    },

    /**
     * **一次性**：兑过就没了，第二次一定失败。
     *
     * 顺序是有讲究的，三道闸每一道的先后都是判断，不是排版：
     *
     * ## 一、先看有没有客户端连着
     *
     * 反过来的话，第二个客户端会收到「已被取走」——把一件常态（另一个窗口开着）说成
     * 一次事故，而这条通报存在的全部理由就是"它响的时候是真出事了"。
     *
     * ## 二、再看那一份还在不在，**然后才看对方出示了什么**
     *
     * 这两道从前是反的，而反着的代价是一条走不出去的死路：
     *
     * 凭据被兑走之后盘上那份记录里就没有 `bootstrap` 字段了，壳读到的是「已被取走」
     * 那一档，而它在那一档**故意发一次不带凭据的请求**，为的就是拿后台服务的权威原因
     * （`lib.rs` 的 `connect_once`）。判"没带凭据"排在前面，它拿到的就是
     * 「本次连接请求没有附带接入凭证」——**一句与真相无关的话**，且那一句的下一步是
     * "退出并重新打开应用"，而重开一次改变不了任何东西。用户唯一的出路是把后台服务
     * 整个杀掉。真相是「它在过、现在没了」，对方带没带并不改变这一点。
     *
     * `absent` 那一档仍然在，含义收窄成它本来的样子：**我这儿有一份，而你什么都没带**。
     *
     * ## 三、兑错不烧票
     *
     * 烧的话，任何人往这条路上发一串垃圾就能让壳连不上，一条谁都能踩的拒绝服务，
     * 且现场与真的失窃分不开。凭据是 32 字节随机、比较是定长的，猜不出来。
     */
    async redeem(presented: string | undefined): Promise<RedeemOutcome> {
      if (state === 'connected') {
        return { ok: false, reason: 'occupied' };
      }
      if (credential === undefined) {
        /*
         * **先答「已被取走」，再补一份。这个先后就是这条裁决的全部。**
         *
         * ### 为什么必须补
         *
         * 「已兑、但从没连上」这个状态从前**只有一个出口**——`clientClosed()`，
         * 而在这个状态下 `clientOpened()` 一次都没发生过，那个事件于是永远不会来。
         * 一个客户端只要在"兑到凭证"与"建起连接"之间死掉（开发服撞上端口占用当场
         * 退出、壳崩在启动途中、用户在启动过程里强退），后台服务就此**永久锁死**，
         * 任何客户端都再也进不来，直到有人手工把它停掉。而"关掉应用之后定时任务继续跑"
         * 正是这个后台服务存在的理由——为了修一次连不上而把它停掉，等于把它退回去。
         *
         * 这与 `reconcile` 修的是同一个病：**一个只能靠某个可能永不到来的事件才走得
         * 出去的状态**。
         *
         * ### 为什么补了之后，「被抢先兑走」那条真警报仍然响得出来
         *
         * 因为**这一次请求照样失败**，而且失败的原因就是「已被取走」。警报的价值是
         * "把静默的完全沦陷降级成一次说得出原因的失败"，它要的是**被看见一次**，
         * 不是永远挡在那里。补出来的那一份让用户的**下一次**尝试走得通，而这一次
         * 他已经看到了。
         *
         * 反过来说，先补再答就等于没修：用户拿到 200，一切正常，那次失窃从此
         * 没有任何一处说得出来。所以顺序有一条用例单独钉着。
         *
         * ### 这一步买不到什么——如实写在这里
         *
         * 一个**刻意**的窃取者可以在兑走之后自己再发一次这样的请求，把警报消耗在
         * 自己身上，用户于是什么都看不到。这确实是本改动让出去的东西。让出它的理由：
         *
         *  - 警报本来就只对**顺手拿走、拿完不管**的那种有效，而那种照旧会被抓到；
         *  - 走到这一步的对方**已经握着会话凭证**（控制面全部方法），能做的事远比
         *    抹掉一句提示严重，而这一整套东西本来就挡不住它（文件头第二段写着
         *    "这堵不死那个洞"）；
         *  - 换来的是"任何一次半途夭折都不会把后台服务锁死"。用一条只对刻意者失效的
         *    警报，换掉一条**对所有人都生效的死锁**，这笔账是划算的。
         */
        await mint();
        return { ok: false, reason: 'consumed' };
      }
      if (presented === undefined || presented === '') {
        return { ok: false, reason: 'absent' };
      }
      const current = credential;
      // 比较走 `token.ts` 那条定长路。这里不许自己写一套：短路比较会把凭据的前缀
      // 从计时里泄出去，而这是一条对端可以反复敲的路。
      if (!tokensEqual(current, presented)) {
        return { ok: false, reason: 'mismatch' };
      }
      /*
       * **同步清掉，再去写盘。** 两个并发的兑换请求里只有一个走得到这一行——清空发生在
       * 任何 `await` 之前，第二个进来时看到的已经是 `undefined`。若等落盘之后再清，
       * 两次请求会各自拿到一份会话凭证，而"一次性"就成了一句注释。
       */
      credential = undefined;
      state = 'pending';
      await enqueue();
      return { ok: true, sessionCredential: options.sessionCredential };
    },

    /**
     * **盘上那份还没兑的凭据当场作废。**
     *
     * 壳在自己这条命里握着会话凭证，掉线重连时不会再兑一次——于是"连上来"这件事完全
     * 可能发生在盘上还 armed 着的时候（一次网络抖动就够）。不作废的话，每一次抖动都在
     * 盘上留下一枚无人认领、却仍然可兑的凭据。
     */
    async clientOpened(): Promise<void> {
      connections += 1;
      state = 'connected';
      if (credential === undefined) {
        return;
      }
      credential = undefined;
      await enqueue();
    },

    /**
     * **正常那条路上谁重铸、什么时候重铸。**
     *
     * 壳退出（或崩了）之后再打开是常态——后台服务还活着，而它手里那份引导凭据早已兑掉。
     * 不重铸的话用户每次重开应用都连不上；无条件重铸（比如兑换成功后立刻补一份）则会让
     * 抢先兑走再也看不见。取的是中间那条：**客户端真的连上来过、并且全部断开之后，
     * 才补一份新的**，于是用户下一次打开应用直接就连得上，一次失败都不必看到。
     *
     * **"兑走了却没人连上来"不走这里**——那一档 `clientOpened()` 一次都没发生过，
     * 这个方法第一行就返回了。它由 `redeem` 自己收场：**先答一次「已被取走」，
     * 再补一份**。理由（为什么必须补、以及为什么补了警报仍然响得出来）完整写在
     * `redeem` 里那一段上，这里不再抄一遍——抄两份的下场是它们迟早分叉。
     */
    async clientClosed(): Promise<void> {
      if (sealed || connections === 0) {
        return;
      }
      connections -= 1;
      if (connections > 0) {
        return;
      }
      state = 'pending';
      await mint();
    },

    /**
     * 账上说"有人连着"、而真实连接数是 0 时，**以真实连接数为准**，把名额还回去。
     *
     * ## 为什么只在兑换那一刻对账，而不是起个定时器
     *
     * 名额这件事**只有被人来兑的那一刻才有意义**。定时器要多一份生命周期、多一个
     * 关不干净的收场，买到的只是"早几秒发现"——而"发现得早"没有任何一个消费者。
     *
     * ## 为什么归零之后照样铸一份
     *
     * 这与「重铸只跟着'真的有客户端连上来过、并且全部断开'走」那条裁决是**同一条**，
     * 不是它的例外：走到这里的前提正是 `connections > 0`，也就是确实有客户端连上来过；
     * 而真实连接数 0 说的正是它们已经全部断开。差别只在于这一次是**查出来的**，
     * 不是被事件告知的。
     *
     * **"兑走了却没人连上来"那一档在这里走不到**——那一档 `connections` 就是 0，
     * 第一个条件就挡住了。于是被抢先兑走仍然会撞上一次说得出原因的失败，
     * 那正是整条一次性凭据裁决买到的唯一一样东西。
     */
    async reconcile(liveConnections: number): Promise<void> {
      if (sealed || connections === 0 || liveConnections > 0) {
        return;
      }
      connections = 0;
      state = 'pending';
      await mint();
    },

    /** 封账并等在飞的落地。`writes` 那条链自己永不 reject，所以这里 `await` 得干净。 */
    async seal(): Promise<void> {
      sealed = true;
      await writes;
    },
  });
}

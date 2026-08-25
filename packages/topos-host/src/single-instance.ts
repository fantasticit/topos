/**
 * **单实例互斥：一个数据根，同一时刻只许有一个后台服务。**（`topos-automation` §1.2）
 *
 * ## 它补的是什么缺口
 *
 * `§1/§2` 的整个前提是「一台机器一个后台服务」，而在这个文件之前**一把锁都没有**：
 * `listen.ts` 绑的是端口 0（内核每次给一个新的，绑成功不构成任何排他性），
 * `bootstrap-credential.ts` 的 `arm()` 走 `writeDaemonEndpoint` **无条件覆盖**
 * `<home>/daemon.json`。两个后台服务同时起来时，后写的那个悄悄接管记录，
 * **先起的那个变成孤儿**——它仍握着会话锁、仍在执行定时任务、仍在消耗配额，
 * 而应用与命令行都只看得见后来那个。这正是 `parent-watchdog.ts` 文件头描述的那种
 * 「看起来一切正常」的最难查故障，只是换了个方向。
 *
 * ## 为什么是端口，不是 `open(path,'wx')` 的锁文件
 *
 * 这道题上一轮在命令行那侧做过一遍（现已随收编退役），结论复核之后照旧：
 *
 *  - **锁文件在持有者非正常死亡之后会留在盘上**。后来者必须"读记录 → 判死活 → 删 →
 *    再建"，而**那一串本身又是一次先读后写**——正要拆掉的竞态从后门原样装回来。
 *  - **那条"判死活"还判不准**。`process-alive.ts` 自陈的局限就在这里：pid 会被系统
 *    回收，一个顶着旧号的无关进程会让死锁被误判成活的（反过来也一样）。
 *  - **端口由内核记账**。进程一没（含 `SIGKILL`、崩溃、断电）锁自动回收，
 *    **盘上不留任何需要判定的残留**，后来者直接 `bind` 一次就知道答案。
 *
 * `flock(2)` / `LockFileEx` 才是教科书答案（同样由内核记账），但 Node 没有可移植的
 * 那个原语——它要一个原生模块，而本仓不引。**端口是这台机器上拿得到的、唯一一个
 * 由内核记账的互斥原语。**
 *
 * ## 端口这条路自己的短处，说清楚
 *
 * 它**认不出占用方是谁**：`EADDRINUSE` 只说"有人占着"，不说是不是我们。于是抢不到
 * 之后这里会连上去问一句（见 {@link acquireSingleInstance}）——**那一问不是互斥判据**，
 * 互斥在 `bind` 那一行就判完了，问只是为了把给用户的那句话说准：
 * 「已有一个后台服务在运行（进程号 N）」与「这个端口被别的程序占着」对用户是
 * 完全不同的两件事，说混了就是把他支去停一个不存在的东西。
 *
 * ## 为什么**不能**用 `DocStore` 做这件事
 *
 * 那份存储明写 `write` 是「后写胜（last-write-wins）」，而 `atomic-write.ts` 的 rename
 * **无条件覆盖**。它保证的是"读不到半截"，**不是"只有一个写者能赢"**——两个进程
 * 同时写，两个都会成功，两个都会以为自己赢了。这条写在这里，是为了挡住下一个人
 * 再试一次。
 *
 * ## 作用域是**数据根**，不是整台机器
 *
 * 要挡的那件坏事是"两个服务抢同一份 `<home>/daemon.json`"，而不同数据根根本不共用
 * 那份记录。取整台机器一把锁会严过头，且代价很具体：同一台机器上第二个用户
 * 从此一个后台服务都起不来，而他与第一个用户毫无关系。
 */
import { createHash } from 'node:crypto';
import { mkdirSync, realpathSync } from 'node:fs';
import { createConnection, createServer, type Server, type Socket } from 'node:net';
import path from 'node:path';
import { BRAND_NAME } from './brand.js';

/**
 * 锁端口的取值区间：`[LOCK_PORT_BASE, LOCK_PORT_BASE + LOCK_PORT_SPAN)`，即
 * 10000–32767 这一整段。
 *
 * 两头都是躲出来的，不是随手挑的：
 *
 *  - **1024 以下**要特权才绑得上；
 *  - **32768 起**是 Linux 缺省的临时端口区间（macOS 与 Windows 从 49152 起）。落在
 *    那里面的话，本机一次普通的出网连接就可能先占走它，而现象是后台服务莫名其妙
 *    起不来——一次谁都复现不了的启动失败。
 *
 * **区间要尽可能宽，理由是实测出来的。** 这里一开始只取了 512 个端口，全仓测试
 * 一跑就撞——那一轮同时有八九个临时数据根各自握着一把锁，生日问题下撞上的概率
 * 三成起步。产线上一台机器只有一两个数据根，可这条推导必须对**并存的每一对**都成立，
 * 而不是对典型情形成立。宽到 22768 之后，同一台机器上十个数据根并存时撞上的概率
 * 约两千分之一。
 *
 * **撞上了不会静默出错**：推导是纯函数，两个数据根撞上同一个端口时，后起的那个
 * 会拿到一句点名说出两个数据根的失败（见 {@link singleInstanceBusyMessage}），
 * 而不是"两个都以为自己赢了"。**这里刻意没有"撞了就换下一个端口"那种退让**——
 * 退让会让两个抢同一个数据根的进程走到不同端口上各自绑成功，把互斥直接抵消掉。
 */
export const LOCK_PORT_BASE = 10_000;
export const LOCK_PORT_SPAN = 22_768;

/** 探问持有者的上限。不是"睡一觉"，是一次问话的超时——理由见 {@link readGreeting}。 */
const PROBE_TIMEOUT_MS = 1_000;

/** 自报家门那一行的类型标记。认不出来就是"不认识的占用方"，不去猜里面的字段。 */
const GREETING_KIND = 'topos-daemon-lock';
const GREETING_VERSION = 1;
/** 自报家门最多收这么多字节。占着端口的要是一个一直灌字节的程序，不能陪它耗内存。 */
const GREETING_MAX_BYTES = 4_096;

/**
 * 占着锁的是谁。
 *
 * **`unknown` 不等于"没人占"**——它的意思是"占着的那个不肯或不能自报家门"，
 * 而那恰恰是最需要说清楚的一档：把它当成"另一个后台服务"，用户会去停一个
 * 根本不存在的东西。
 */
export type LockHolder =
  | { readonly kind: 'daemon'; readonly pid: number; readonly home: string }
  | { readonly kind: 'unknown' };

export interface SingleInstanceHeld {
  readonly ok: true;
  readonly port: number;
  /** 规范化之后的数据根。锁的作用域就是它。 */
  readonly home: string;
  /**
   * 还锁。**幂等**。
   *
   * 正常收场走它；`SIGTERM` 由 `main.ts` 的信号处理器转成一次正常收场，也走它；
   * **`SIGKILL` 一步都走不到，而那正好不需要处理**——进程一没内核就把端口收回去，
   * 盘上没有任何东西需要下一个人去判定。这是选端口买到的全部东西。
   */
  release(): Promise<void>;
}

export interface SingleInstanceBusy {
  readonly ok: false;
  readonly port: number;
  /** 规范化之后的数据根，**本次这一个**。持有者那一个在 `holder` 里。 */
  readonly home: string;
  readonly holder: LockHolder;
}

export type SingleInstanceOutcome = SingleInstanceBusy | SingleInstanceHeld;

export interface SingleInstanceOptions {
  readonly home: string;
  /** 钉死端口。**只给用例用**——产线一律按数据根推导，两个进程才算得出同一个数。 */
  readonly port?: number | undefined;
  /** 自报家门时说的进程号。不给就是本进程。 */
  readonly pid?: number | undefined;
}

/**
 * 数据根的规范形式。**同一个目录的不同写法必须落到同一个字符串上**，否则
 * `--home /x` 与 `--home /x/` 会推出两个端口，两个后台服务各拿一把锁、
 * 一起去抢同一份 `<home>/daemon.json`——这把锁于是等于没加。
 *
 * `realpathSync` 那一步是为符号链接准备的（macOS 上 `/var` → `/private/var`，
 * 系统临时目录全在它下面）。
 *
 * ## 目录不存在时退回 `path.resolve`，而那条兜底**曾经就是这把锁的洞**
 *
 * 它此前的辩护是「"目录还不存在"的时刻本来也不可能有第二个实例握着它」。那句话对
 * **那一刻**成立，对**那之后**不成立：首启的那个服务用非规范路径算出一个端口绑上、
 * 绑一辈子，而它一起来就把数据根建出来了；此后每一次启动都走 realpath 这条分支，
 * 算出**另一个**端口，两个都 `bind` 成功。实测（macOS，`$TMPDIR` 天然在
 * `/var → /private/var` 这条软链下）：目录不存在时 15359，目录建好之后 15308。
 *
 * 后果正是本文件头逐字描述的那个孤儿故障：两个服务同时跑定时任务、都写
 * `daemon.json`、都烧配额，而应用只连得上其中一个。
 *
 * 修法在 {@link acquireSingleInstance}：**取锁之前先把数据根建出来**，让 realpath
 * 永远走得通。这里的兜底因此退化成一条"建不出来时也别把话说死"的保险丝——
 * 本函数**刻意仍然不碰盘**：它是纯函数，`singleInstancePort()` 经它导出给外部
 * （用例夹具就在算这个数），一个算端口的函数不该在 `/srv/topos-a` 这种路径上
 * 顺手建目录。
 */
export function canonicalHome(home: string): string {
  const resolved = path.resolve(home);
  try {
    return realpathSync(resolved);
  } catch {
    return resolved;
  }
}

/**
 * 取锁之前**先把数据根建出来**，好让 {@link canonicalHome} 的 realpath 走得通。
 *
 * 建不出来（权限、路径上挡着一个同名文件）时**不在这里报错**：互斥的判据是 `bind`
 * 那一行，而"数据根建不出来"会在随后第一次落盘时以一条说得出原因的失败现形。
 * 在这里抢先抛，等于把一个存储问题伪装成一次互斥失败。
 *
 * **它改变了"取锁"这一步的副作用**：取锁现在会碰盘。核过一遍——本包里唯一依赖
 * "数据根保持空目录"的是 `single-instance-race.test.ts` 那条「`SIGKILL` 之后盘上
 * 不留残留」，而它判的是 `readdirSync(home)` 为空；`mkdir` 一个已经存在的目录
 * 不往里放任何东西，那条断言一字不动。
 */
function ensureHome(home: string): void {
  try {
    mkdirSync(home, { recursive: true });
  } catch {
    // 见上：这里不是报这件事的地方。
  }
}

/**
 * 这个数据根对应的锁端口。**纯函数**——两个进程各算各的，必须算出同一个数。
 *
 * 用摘要而不是"从某个基准往上找第一个空闲端口"：后者会让两个进程落到不同端口上，
 * 而那正是这把锁要防的事。
 */
export function singleInstancePort(home: string): number {
  const digest = createHash('sha256').update(canonicalHome(home)).digest();
  // 取 32 位再取模：区间不是 2 的幂，取 16 位的话前 20000 个端口会比后 2768 个多分到
  // 一半的概率——白白把本来就要靠宽度换来的那点余量削掉三分之一。
  return LOCK_PORT_BASE + (digest.readUInt32BE(0) % LOCK_PORT_SPAN);
}

/**
 * 抢这个数据根的单实例锁。
 *
 * **互斥的全部判据是 `bind` 成不成功**，一行读盘都没有。抢不到之后才去连上那个端口
 * 问一句"你是谁"，而那一问只影响给用户的措辞，不影响结论——顺序反过来（先问再绑）
 * 就是把"读记录 → 判死活 → 再写"那条竞态原样请回来。
 */
export async function acquireSingleInstance(
  options: SingleInstanceOptions,
): Promise<SingleInstanceOutcome> {
  /*
   * **先把数据根建出来，再规范化。** 顺序反过来就是这把锁曾经的那个洞：
   * 目录还不存在时 realpath 走不通，退回 `path.resolve` 算出一个端口；而这个进程
   * 一起来就把目录建出来了，于是**下一次启动算出的是另一个端口，两个都绑得上**。
   * 整段推导与实测数字写在 `canonicalHome` 上。
   */
  ensureHome(path.resolve(options.home));
  const home = canonicalHome(options.home);
  const port = options.port ?? singleInstancePort(home);
  const pid = options.pid ?? process.pid;
  const greeting = `${JSON.stringify({ home, kind: GREETING_KIND, pid, v: GREETING_VERSION })}\n`;
  /**
   * 此刻还连着的那些。**还锁时要把它们掐掉**，理由见 {@link releaseOnce}。
   *
   * 记一份表而不是靠 `server.close()` 自己等：`socket.end()` 只关我们这一侧，
   * 一个不回 FIN 的对端会让 `close()` 的回调永远不来。
   */
  const live = new Set<Socket>();
  const server = createServer((socket) => {
    live.add(socket);
    socket.on('close', () => {
      live.delete(socket);
    });
    /*
     * **对端发 RST 不许把进程打死。** 问话的那一位拿到这一行就 `destroy()`，
     * 于是这条 socket 上会 emit 一个没有监听者的 `'error'`——EventEmitter 对此的反应
     * 是抛出去，而 Node 22 对无人处理的异常的反应是退出进程。被打死的正好是这把锁
     * 要保护的那个后台服务（`listen.ts` 里同一条坑，同一个处置）。
     */
    socket.on('error', () => {
      socket.destroy();
    });
    socket.end(greeting);
  });
  if (!(await listenExclusively(server, port))) {
    return { holder: await askHolder(port), home, ok: false, port };
  }
  return { home, ok: true, port, release: releaseOnce(server, live) };
}

/**
 * 绑上这个端口，**且只绑回环**。绑上了返回 `true`，被别人占着返回 `false`。
 *
 * 只绑 `127.0.0.1`：绑到全部网卡上的话，这台机器的进程号与数据根路径会答给网络上
 * 任何一个连过来的人，而这把锁一个字节都不需要跨机可见。
 */
function listenExclusively(server: Server, port: number): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const onError = (error: NodeJS.ErrnoException): void => {
      /*
       * **只有 `EADDRINUSE` 算"别人拿着"。** 其余（`EACCES`、地址族不支持、
       * 端口被系统策略挡下）是真出事了，把它们一并说成"已有一个后台服务在运行"，
       * 用户会去停一个不存在的东西，而真正的原因一个字都没露出来。
       */
      if (error.code === 'EADDRINUSE') {
        resolve(false);
        return;
      }
      reject(error);
    };
    server.once('error', onError);
    server.listen(port, '127.0.0.1', () => {
      server.off('error', onError);
      // 起来之后的错误不许静默丢掉，更不许抛——抛出去就是把被保护的那个进程打死。
      server.on('error', (error: unknown) => {
        process.stderr.write(`[topos-host] 单实例锁出错：${String(error)}\n`);
      });
      /*
       * **`unref()`**：这把锁不该成为"进程为什么还没退出"的答案。端口占着与事件循环
       * 转着是两件事——进程活着端口就归它，`unref` 一个字节都不放松互斥，却能让一个
       * 已经无事可做的进程正常退出（用例尤其吃这一条：忘了还锁就会挂住整个 suite）。
       */
      server.unref();
      resolve(true);
    });
  });
}

/**
 * 把还锁做成**幂等**的那一层。
 *
 * 收场有三条路会触发（关停行、`SIGTERM`、`SIGINT`），而第二次 `close()` 会带
 * `ERR_SERVER_NOT_RUNNING` 回来。让它抛出去就是一个无人处理的 rejection，
 * Node 22 对此的反应是打堆栈加非零退出——日志看起来像一次崩溃，而实际关得好好的。
 *
 * ## `closeAllConnections()` 不是可选的
 *
 * `server.close(cb)` 只停止收新连接，**回调要等所有既有连接结束**。而问话那一侧
 * （`readGreeting`）走完就 `destroy()` 这条约定，对任何**不是我们**的对端都不成立：
 * 端口扫描器、健康探针、一个开着 `allowHalfOpen` 的客户端，连上来读走那一行之后
 * 就那么挂着。`socket.end(greeting)` 只关我们这一侧，对端不回 FIN 这条连接就一直在。
 *
 * 实测过：对端 `allowHalfOpen: true` 时 `release()` **永不 resolve** → `daemon.stop()`
 * 挂住 → **`SIGTERM` 之后进程不退**。而那时用户唯一的下一步是 `SIGKILL`，那一刀会把
 * 会话锁交还、端点记录删除、心跳文件清理一起切掉——恰好是这条收场路径存在的全部理由。
 *
 * 掐掉它们没有任何损失：这个端口上唯一的业务是"自报家门"，而锁都要还了，
 * 还在读那一行的人拿到的答案也已经过期。
 *
 * **自己记一份连接表**，而不是 `closeAllConnections()`：后者是 `http.Server` 的方法，
 * `net.Server` 上没有（`listen.ts` 那边用得上是因为它是 HTTP 面）。
 */
function releaseOnce(server: Server, live: ReadonlySet<Socket>): () => Promise<void> {
  let closing: Promise<void> | undefined;
  return () => {
    closing ??= new Promise<void>((resolve) => {
      server.close(() => {
        resolve();
      });
      // 排在 `close()` **之后**：先停止收新连接，再掐掉已经在的那些，
      // 中间没有"刚掐完又进来一条"的窗口。
      for (const socket of [...live]) {
        socket.destroy();
      }
    });
    return closing;
  };
}

/** 连上锁端口问一句"你是谁"。答不上来、答得不对、不答，一律是"不认识的占用方"。 */
async function askHolder(port: number): Promise<LockHolder> {
  const line = await readGreeting(port);
  return line === undefined ? { kind: 'unknown' } : parseGreeting(line);
}

function readGreeting(port: number): Promise<string | undefined> {
  return new Promise((resolve) => {
    const socket = createConnection({ host: '127.0.0.1', port });
    let text = '';
    /*
     * **这一问必须有上限。** 占着端口的可能是一个接了连接就再也不说话的程序，
     * 而这条路走在启动的关键路径上——没有上限的话后台服务会挂在这里不动，
     * 现象是"启动之后什么都没发生"，比原来那个缺口还难查。
     *
     * 它不是 `rules/coding-standards.md` 禁的那种"睡 N 毫秒然后直接断言"：
     * 这里等的是对端说话，超时是**答不上来**这个结论本身。
     */
    const timer = setTimeout(() => {
      done(undefined);
    }, PROBE_TIMEOUT_MS);
    timer.unref();
    const done = (value: string | undefined): void => {
      clearTimeout(timer);
      socket.destroy();
      resolve(value);
    };
    socket.setEncoding('utf8');
    socket.on('data', (chunk: string) => {
      text += chunk;
      const end = text.indexOf('\n');
      if (end >= 0) {
        done(text.slice(0, end));
        return;
      }
      if (text.length > GREETING_MAX_BYTES) {
        done(undefined);
      }
    });
    socket.on('error', () => {
      done(undefined);
    });
    socket.on('end', () => {
      done(text.split('\n')[0]);
    });
  });
}

function parseGreeting(line: string): LockHolder {
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    return { kind: 'unknown' };
  }
  if (typeof parsed !== 'object' || parsed === null) {
    return { kind: 'unknown' };
  }
  const { home, kind, pid, v } = parsed as Record<string, unknown>;
  const known =
    kind === GREETING_KIND &&
    v === GREETING_VERSION &&
    typeof home === 'string' &&
    Number.isInteger(pid) &&
    (pid as number) > 0;
  return known ? { home: home as string, kind: 'daemon', pid: pid as number } : { kind: 'unknown' };
}

/**
 * 抢不到锁时**给用户看的那一句**。
 *
 * 三段式（`rules/user-facing-copy.md`）：发生了什么 / 为什么 / 下一步。三档分开写，
 * 因为它们的下一步各不相同——**合成一句"已有实例在运行"是把两件事说成一件**，
 * 而其中一件（端口被别的程序占着）里，用户去停 Topos 是白费力气。
 *
 * 用词以命令行向导上那个名字为准：数据根在界面上叫**「数据根目录」**
 * （`topos-cli/src/commands/setup.ts` 的那个 `label`）。
 *
 * **进程号带上，但不带字段名**（与 `session-lock.ts` 的 `sessionBusyMessage` 同一条
 * 裁决）：那是事后唯一能对上号的东西，而用户读到的仍是中文。
 */
export function singleInstanceBusyMessage(busy: SingleInstanceBusy): string {
  const port = String(busy.port);
  if (busy.holder.kind !== 'daemon') {
    return (
      `${BRAND_NAME} 后台服务未能启动：本机端口 ${port} 已被其他程序占用，` +
      '因此无法确认当前是否已有一个后台服务在运行。' +
      '后台服务用这个端口保证同一个数据根目录只运行一个实例，占不到它就无法安全启动——' +
      '两个实例同时运行时，应用只连得上其中一个，另一个会在后台继续执行定时任务并消耗配额。' +
      `请结束占用本机端口 ${port} 的程序后重试；若无法确定是哪个程序，重新启动计算机也可以释放该端口。` +
      '若该端口长期被其他程序占用，也可以把数据根目录换到其他位置——该端口由数据根目录的路径推导得出，换一个位置即换一个端口。'
    );
  }
  const pid = String(busy.holder.pid);
  if (busy.holder.home === busy.home) {
    return (
      `${BRAND_NAME} 后台服务未能启动：本机上已有一个后台服务正在使用同一个数据根目录运行` +
      `（进程号 ${pid}）。` +
      '同一个数据根目录在同一时刻只允许运行一个后台服务，否则两个服务会各自写入连接信息并互相覆盖，' +
      '应用最终只连得上其中一个，另一个会在后台继续执行定时任务并消耗配额。' +
      '若需要重新启动，请先执行 topos daemon stop 停止正在运行的那一个，再重新启动。'
    );
  }
  return (
    `${BRAND_NAME} 后台服务未能启动：本机端口 ${port} 已被另一个 ${BRAND_NAME} 后台服务占用，` +
    `它使用的数据根目录是 ${busy.holder.home}（进程号 ${pid}），而本次要启动的是 ${busy.home}。` +
    '该端口由数据根目录的路径推导得出，两个不同的数据根目录在极少数情况下会推导出同一个端口。' +
    `请把环境变量 TOPOS_HOME 设为 ${busy.holder.home} 后执行 topos daemon stop 停止那个后台服务，` +
    '或把本次的数据根目录换到其他位置后重试。'
  );
}

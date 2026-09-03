/**
 * **后台服务把「连哪儿、拿什么连」落在盘上的那一份记录。**
 *
 * ## 为什么会有这个文件
 *
 * 壳 spawn sidecar 的年代，端口与令牌走的是 child 的 stdout（`main.ts` 一行
 * `sidecarHello`），一个字节都不碰盘。壳不再 spawn 之后（`topos-automation` §2），
 * 那条通道的前提没了——客户端与后台服务之间不再有父子关系，只剩下一个约定好的落点。
 *
 * ## 它曾经是本仓最危险的一份文件
 *
 * 这里从前落的是**控制面的长期令牌**，而那把令牌是控制面**全部方法**的权限：
 * `session.submit`（任意提示词 → 任意工具）、`model.channel.upsert`（改端点 → 把密钥外发到别处）、
 * `plugin.kernel.approve`（内核级插件授信，**那道闸防的正是"模型给自己装插件"**）、
 * `session.takeover`、`host.shutdown`。
 *
 * **现在落的是一次性引导凭据**（`bootstrap-credential.ts`）：兑一次换成会话凭证，
 * 兑掉即失效。这**没有**把洞堵死——抢先兑走它的仍然拿得到同一条控制面——买到的是
 * 「拿走这件事会被发现」：壳随后当场连不上，而那是用户看得见的一次失败。
 * 完整的时序、残留风险与重铸规则在 `bootstrap-credential.ts` 的文件头。
 *
 * 因此这里的每一条都不是可选的：
 *
 *  1. **落点必须逐字落在 `@topos/core` 那份受保护清单上**（{@link assertProtectedLanding}）。
 *     不在清单上就**拒绝写**——"有人挪个目录，保护无声失效"这件事在这里是响的。
 *  2. **权限 0600**（`writeFileAtomic` 的缺省），同机别的用户读不到。
 *  3. **原子替换**：坏一半的端点文件不是"坏一行还能续写"，是整份连不上。
 *  4. **陈旧记录不许把凭据交出去**（见 {@link readDaemonEndpoint}）。
 *
 * ## 挡不住的那条，说清楚
 *
 * `CREDENTIAL_FILES` 挡的是 `Read` / `Grep` / `Glob`。模型的 `Bash` 在 `$HOME` 里
 * `cat <home>/daemon.json` 照样读得到，**工具面拦不住它**（与 `config.json` 同一个
 * 已知口子）。0600 挡的是**别的用户**，不是同一个用户下的受限进程。**这一条至今没有堵住**，
 * 换成一次性引导凭据改变的只是"读到之后会发生什么"：读到的人必须**动手兑**才拿得到权限，
 * 而兑这个动作会把壳的那一份烧掉。不在这里假装它已经解决了。
 */
import { readFile, rm } from 'node:fs/promises';
import path from 'node:path';

import { runtimeCriticalPaths } from '@topos/core/deploy';
import { writeFileAtomic } from '@topos/core/extension';

import type { LauncherIdentity } from './launcher-identity.js';
import { isTokenShaped } from './token.js';

/**
 * 端点文件的名字。**只有一段，落在数据根的根上**，与 `home.json` / `config.json` 并列。
 *
 * 不是随手挑的：`runtimeCriticalReason` 的**文件**分支只在路径恰好一段时才查
 * （`segments.length === 1`），而目录那张表是「先列先胜」的——嵌在 `users/` 之下的
 * 新条目永远轮不到。挪深一层的代价很具体：挡写与挡读两份保护里只剩一份表达得出来。
 */
export const DAEMON_ENDPOINT_FILENAME = 'daemon.json';

/**
 * 记录格式的版本。认不出来就当 `malformed`，不去猜里面的字段。
 *
 * **v1 里那个 `token` 字段是控制面的长期令牌，因此 v1 一律不认。** 认它等于继续
 * 接受一把躺在盘上的长期凭证——那正是这次要换掉的东西。旧记录读回 `malformed`、
 * 壳当场说不出话来重连，代价是一次重启；认下去的代价是这次改动等于没做。
 */
const ENDPOINT_VERSION = 2;

/** 端口号的合法区间（0 不算——那是"随便给一个"的意思，落到盘上就是没意义的记录）。 */
const PORT_RANGE = { max: 65_535, min: 1 } as const;

/** 控制面只绑回环，读回来的地址不是回环就说明这份记录被人动过。 */
const LOOPBACK = new Set(['127.0.0.1', '::1', 'localhost']);

export interface DaemonEndpoint {
  /** 控制面绑的地址。只可能是回环。 */
  readonly address: string;
  /** 写这份记录的那个进程。**陈旧判定的全部依据**。 */
  readonly pid: number;
  readonly port: number;
  /**
   * **一次性引导凭据**。兑一次换成会话凭证，兑掉之后**这个字段就不在了**——
   * 盘上没有它，就没有第二次机会。账在进程内存里（`bootstrap-credential.ts`），
   * 这里落的只是一份供客户端读取的副本：自己往文件里塞一份是兑不过去的。
   */
  readonly bootstrap?: string | undefined;
  /**
   * **起这个后台服务的那份入口**（`launcher-identity.ts`）。
   *
   * 壳靠它判"跑着的这个是不是我这一版"：壳退出时后台服务刻意活下来，而它此前会
   * 复用任何一个够得着的实例——换了新包，界面连的仍是旧后台服务，且没有一处说得出。
   *
   * **可缺省，且缺席不是异常**：上一版后台服务写的记录里没有这一栏，本进程说不出
   * 自己是被哪一份起来的时候（`process.argv[1]` 缺席）也没有。缺席的含义是
   * 「这一侧说不出来」，壳对此的处置是不动它。
   */
  readonly launcher?: LauncherIdentity | undefined;
}

/** 带着一份可兑引导凭据的记录。`live` 那一档给的就是它。 */
export interface ArmedEndpoint extends DaemonEndpoint {
  readonly bootstrap: string;
}

/**
 * 读端点文件的结果。**五档，而且"陈旧"那一档结构里没有凭据字段**。
 *
 * 不给凭据不是"调用方应当自觉不用"，是让它**根本拿不到**：写记录的进程死了之后，
 * 内核会收回那个端口，随后它可能被这台机器上任何一个进程占去。照着陈旧记录连过去，
 * 第一件事就是把凭据发给对方——那份凭据当场落到陌生进程手里。
 * 把这条约束写进类型，就不必指望每一个调用点都记得它。
 *
 * `consumed` 与 `live` 的区别只有一个：**盘上还有没有可兑的那一份**。
 * `consumed` 不等于"出事了"——有客户端连着的时候盘上本来就不该留凭据。到底是
 * 哪一种，只有后台服务自己说得清（`bootstrap-credential.ts` 的 `redeem` 会告诉客户端）。
 */
export type DaemonEndpointRead =
  | { readonly state: 'missing' }
  | { readonly file: string; readonly state: 'malformed' }
  | { readonly file: string; readonly pid: number; readonly port: number; readonly state: 'stale' }
  | { readonly endpoint: DaemonEndpoint; readonly file: string; readonly state: 'consumed' }
  | { readonly endpoint: ArmedEndpoint; readonly file: string; readonly state: 'live' };

export interface ReadEndpointDeps {
  /** 这个 pid 还活着吗。**注入是为了测得出陈旧那一档**，不必去杀一个真进程。 */
  readonly alive?: ((pid: number) => boolean) | undefined;
}

/** 这个数据根下端点文件的绝对路径。 */
export function daemonEndpointPath(home: string): string {
  return path.join(home, DAEMON_ENDPOINT_FILENAME);
}

/**
 * 这个落点在 `@topos/core` 那份受保护清单上吗；不在就当场抛。
 *
 * **这是"挪个目录"那件事唯一响得出来的地方。** 保护清单在 core、落点在本包，
 * 两边各写一个字面量的话，谁改了哪一边都不会有任何一处报错，而后果是引导凭据躺在一个
 * 模型读得到、也改得动的位置上。
 *
 * 判的是**逐字在册**（`includes`），不是"`runtimeCriticalReason` 说了句什么"：把落点
 * 挪进 `users/` 之下，那个函数照样会返回一句理由（继承自 `users/` 那条目录条目），
 * 而 `CREDENTIAL_FILES` 走的是**整段相等**，挡读那一侧当场就没了。宽一点的判据在这里
 * 恰好放过唯一真正危险的那种挪法。
 */
export function assertProtectedLanding(home: string, file: string): void {
  if (runtimeCriticalPaths(home).includes(file)) {
    return;
  }
  throw new Error(
    `拒绝把引导凭据写到 ${file}：这个落点不在运行时保护清单上。` +
      '兑走这份凭据的人拿到的是控制面的全部权限，落在清单之外就等于模型读得到、也改得动它。' +
      '把落点改回数据根下的单个文件，并在 `scope/runtime-access.ts` 的两份清单里各加一条。',
  );
}

/**
 * 把端点记录落盘。**原子替换 + 0600**，且落点不在保护清单上就拒绝写。
 *
 * 权限跟着 `writeFileAtomic` 的缺省（`PRIVATE_FILE_MODE`，即 0600）走，**刻意不在这里
 * 复述那个数字**：复述一遍就是第二份事实，而两份事实里迟早有一份被放宽，且放宽的
 * 那一天没有任何地方会报错。
 */
export async function writeDaemonEndpoint(home: string, endpoint: DaemonEndpoint): Promise<string> {
  const file = daemonEndpointPath(home);
  assertProtectedLanding(home, file);
  await writeFileAtomic(file, `${JSON.stringify({ v: ENDPOINT_VERSION, ...endpoint })}\n`);
  return file;
}

/**
 * 收场时把端点记录带走。**幂等**——不在就当已经删掉了。
 *
 * 幂等不是洁癖：收场有三条路会触发（壳没了、信号、关停行），而第二次抛出去的东西
 * 会变成一个无人处理的 rejection，Node 22 对此的反应是打堆栈加非零退出——日志看起来
 * 像一次崩溃，而真实情况是关得好好的。
 *
 * **它挡不住 `SIGKILL`**：那条路一步都走不到，盘上会留下一份陈旧记录。那正是
 * {@link readDaemonEndpoint} 的陈旧判定存在的理由——删除是"干净的时候顺手清掉"，
 * 不是正确性的依赖。
 */
export async function removeDaemonEndpoint(home: string): Promise<void> {
  await rm(daemonEndpointPath(home), { force: true });
}

/**
 * 读端点记录，并当场判定它**还作数吗**。
 *
 * ## 陈旧判定：只认"写它的进程还在"
 *
 * `process.kill(pid, 0)` 不发信号，只问内核这个 pid 在不在、以及我够不够格给它发信号。
 * 抛 `ESRCH`（不在）与抛 `EPERM`（在，但是别人的进程）**都判为陈旧**：后者说明这个
 * pid 已经被另一个用户的进程占去了，我们那个后台服务早就不在了。
 *
 * **这条判定挡不住 pid 复用**：进程死后 pid 被系统绕回来分配给另一个进程，那时这里
 * 会误判为"活着"。挡得住的那部分是主要形态（`SIGKILL`、掉电、崩溃之后残留的记录），
 * 挡不住的那部分需要一个跨进程的存活凭据（文件锁一类），而本仓没有可移植的那个原语。
 * 如实记在这里，不假装判定是完备的。
 *
 * ## 判为陈旧之后**不删文件**
 *
 * 删是有副作用的动作，而这条路上最可能的调用者是一个正准备起来的后台服务——它随后
 * 就会用自己的记录覆盖掉这一份。在这里抢先删掉，只会和那次写抢同一个名字。
 */
export async function readDaemonEndpoint(
  home: string,
  deps: ReadEndpointDeps = {},
): Promise<DaemonEndpointRead> {
  const file = daemonEndpointPath(home);
  const raw = await readTextOrUndefined(file);
  if (raw === undefined) {
    return { state: 'missing' };
  }
  const endpoint = parseEndpoint(raw);
  if (endpoint === undefined) {
    return { file, state: 'malformed' };
  }
  const alive = deps.alive ?? processAlive;
  if (!alive(endpoint.pid)) {
    // 凭据**不进这个结构**：见 `DaemonEndpointRead` 的文档。
    return { file, pid: endpoint.pid, port: endpoint.port, state: 'stale' };
  }
  const { bootstrap } = endpoint;
  if (bootstrap === undefined) {
    return { endpoint, file, state: 'consumed' };
  }
  return { endpoint: { ...endpoint, bootstrap }, file, state: 'live' };
}

/**
 * 文件不在就是 `undefined`；**读得到但读不动**（权限被改成 0000、它其实是个目录）
 * 一律当"内容不对"，交给上面判 `malformed`。
 *
 * 不区分这两种失败，是因为调用方对它们的处置完全一样：这份记录用不了，当作没有。
 * 区分开来只会多两条谁都不会走的分支。
 */
async function readTextOrUndefined(file: string): Promise<string | undefined> {
  try {
    return await readFile(file, 'utf8');
  } catch (cause) {
    return (cause as NodeJS.ErrnoException).code === 'ENOENT' ? undefined : '';
  }
}

/**
 * 把盘上的字节解析成一份记录；有一项对不上就是 `undefined`。
 *
 * **地址必须是回环**：能改这份文件的人未必读得到里面的凭据（0600 挡的是别的用户），
 * 但他能把地址改到别处、凭据换成自己的——客户端照着连过去，此后用户以为在和自己的
 * 运行时说话，实际上对面是别人的进程，而它看得见每一句提示词。判定与 `listen.ts`
 * 绑定时那条 `isLoopback` 同义。
 *
 * **凭据字段缺席是合法的**（兑掉了、或者正有客户端连着），但它一旦在，就必须是本
 * 运行时铸得出来的形状——半截字符串、被人塞了一句话，一律当整份记录不可用。
 */
function parseEndpoint(raw: string): DaemonEndpoint | undefined {
  const parsed = parseJson(raw);
  if (parsed === undefined || parsed.v !== ENDPOINT_VERSION) {
    return undefined;
  }
  const { address, bootstrap, pid, port } = parsed;
  const wellFormed =
    typeof address === 'string' &&
    LOOPBACK.has(address) &&
    Number.isInteger(pid) &&
    (pid as number) > 0 &&
    Number.isInteger(port) &&
    (port as number) >= PORT_RANGE.min &&
    (port as number) <= PORT_RANGE.max &&
    (bootstrap === undefined || isTokenShaped(bootstrap));
  if (!wellFormed) {
    return undefined;
  }
  const launcher = launcherOf(parsed.launcher);
  return {
    address: address as string,
    pid: pid as number,
    port: port as number,
    ...(bootstrap === undefined ? {} : { bootstrap: bootstrap as string }),
    ...(launcher === undefined ? {} : { launcher }),
  };
}

/**
 * 记录里那份入口身份。**这一栏坏了只丢这一栏，不丢整份记录。**
 *
 * 它不参与连接安全（那是地址与凭据两条的事），只用来判版本漂移。把整份记录判成
 * 认不出，代价是一个**活着的**后台服务连不上——比"这一次判不出版本"严重得多，
 * 而且严重的方向正好是这条改动要修的那个。
 */
function launcherOf(value: unknown): LauncherIdentity | undefined {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  const { entry, mtimeMs, size } = value as Record<string, unknown>;
  if (typeof entry !== 'string' || entry === '') {
    return undefined;
  }
  if (!Number.isFinite(mtimeMs) || !Number.isInteger(size)) {
    return undefined;
  }
  return { entry, mtimeMs: mtimeMs as number, size: size as number };
}

function parseJson(raw: string): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(raw);
    return typeof value === 'object' && value !== null
      ? (value as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * 这个 pid 现在有进程占着吗。
 *
 * `kill(pid, 0)` 是 POSIX 与 Windows 上都成立的那条问法（Node 在 Windows 上把它翻成
 * 一次 `OpenProcess`）。**只有一个字都不抛才算活着**：`EPERM` 说明这个 pid 归别人了，
 * 那正是"我们那个进程早没了"的证据之一。
 */
function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

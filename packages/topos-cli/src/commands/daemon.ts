/**
 * `topos daemon start | status | stop | uninstall`。
 *
 * ## 这四条命令的主语换了
 *
 * 它们从前管的是**命令行自己那套后台服务**：自己的单实例锁（固定端口 47918）、自己
 * 的控制通道、自己的实例文件（`<home>/daemon/instance.json`，里面躺着一把长期控制面
 * 口令）。那套东西与桌面宿主互不知情，且它拉起来的进程**没有控制面、没有自动化存储、
 * 没有调度器**——壳读的是 `<home>/daemon.json`，那份文件压根不会出现。
 *
 * **一台机器一个后台服务，就是 `@topos/host` 那个**（`bin/topos-host.mjs` →
 * `startDaemon()`）。这四条命令现在是它的**客户端**：
 *
 *  - `start` —— 拉起宿主那个入口（`daemon-host.ts`），命令行自己不再跑任何运行时；
 *  - `status` —— 读它留下的两份记录（`daemon-records.ts`）；
 *  - `stop` —— 停这一次，**不动**开机自启注册；
 *  - `uninstall` —— 停掉**且**撤销注册。撤不掉时退出码非零，并说清"它下次登录还会
 *    回来"。只停不撤而报成功，就是把这件事瞒下去。**没有卸载路径的自启是流氓软件的
 *    定义**，这一条与谁在跑无关，一个字都没变。
 *
 * ## `stop` 为什么是"发信号给进程号"
 *
 * 宿主的入口**没有 `stop` 子命令**——它的收场走 stdin 上的关停行、`SIGTERM` 与
 * `SIGINT`。关停行那条要求是它的父进程，而本命令不是；控制面上的 `host.shutdown`
 * 要会话凭证，而引导凭据被先连上的客户端兑走之后（`consumed`）本命令拿不到。
 * 剩下的就是 `daemon.json` 里那个进程号，以及宿主自己装着的 `SIGTERM` 处理器
 * ——它在里面走的是**完整的收场**（停止收连接 → 还会话锁 → 停心跳 → 拆运行时 →
 * 删记录），不是硬杀。
 *
 * **一条平台欠账如实记**：Windows 上没有可捕获的 `SIGTERM`，`process.kill` 在那里
 * 会把进程直接终止，收场那几步一步都走不到（残留的会话锁会冒充"上次崩了"）。
 * 堵它要给宿主开一条不要会话凭证的关停通道，那是 `@topos/host` 那一侧的事。
 *
 * 面向用户的字串按 `rules/user-facing-copy.md`：失败一律三段式（发生了什么 / 为什么 /
 * 接下来做什么），而"接下来做什么"指向的必须是**此刻真的执行得了的一条命令**。
 * 三段拼装走 `remedyText`，让用例守得住"那一段在不在"，而不必去断言那一段的字面。
 */
import { spawn } from 'node:child_process';

import { resolveAgentHome } from '@topos/core';
import type { HealthVerdict } from '@topos/core/health';
import { automationHealthDetail } from '@topos/plugin-automation/node';

import { EXIT_CODES } from '../exit-codes.js';

import { DAEMON_ACTIONS } from './args.js';
import { autostartRegistrarFor } from './daemon-autostart.js';
import { hostEntryOf, hostLaunchCommand } from './daemon-host.js';
import {
  daemonRecordPathsOf,
  processAlive,
  readDaemonHealth,
  readDaemonProcess,
  readLastHeartbeatAt,
} from './daemon-records.js';
import { resolveHome } from './settings.js';
import type { AutostartRegistrar } from './daemon-autostart.js';
import type { DaemonAction } from './args.js';
import type { HostEntry } from './daemon-host.js';
import type { DaemonProcessFacts, DaemonRecordPaths } from './daemon-records.js';
import type { CliIo } from '../cli.js';
import type { EnvTable } from './config.js';

export { DAEMON_ACTIONS };
export type { DaemonAction };

/** 等它退出的上限。宿主的收场是几步文件操作，不排空在途运行，用不了这么久。 */
const DEFAULT_STOP_TIMEOUT_MS = 30_000;

/** 轮询 tick。**每一次都重新判条件**，成立即返回——不是"睡 N 毫秒然后直接断言"。 */
const DEFAULT_POLL_MS = 50;

/**
 * 三段式错误消息。**结构而不是字面**：`rules/user-facing-copy.md` 末段禁止用断言文案
 * 来守措辞，用例守的是这三段在不在。
 */
export interface Remedy {
  /** 发生了什么——具体到那件事。 */
  readonly what: string;
  /** 为什么——用户理解得了的原因，不是异常类名。 */
  readonly why: string;
  /** 接下来做什么——一条他此刻真的执行得了的动作。 */
  readonly next: string;
}

export function remedyText(remedy: Remedy): string {
  return [remedy.what, remedy.why, remedy.next].join('\n');
}

/** 发一次终止信号的三种结局。**"发不出去"与"它已经没了"必须分得开**。 */
export type TerminateOutcome = 'sent' | 'gone' | 'denied';

/** 拉起宿主的结局。**"起不来"不是一个退出码**——那时压根没有进程给得出退出码。 */
export type HostLaunchOutcome =
  { readonly ok: true; readonly code: number } | { readonly ok: false; readonly detail: string };

export interface DaemonDeps {
  readonly io: CliIo;
  readonly env: EnvTable;
  readonly homedir?: string | undefined;
  readonly platform?: NodeJS.Platform | undefined;
  readonly autostart?: AutostartRegistrar | undefined;
  /** 进程存活探测。注入是为了测得出"记录在、写它的进程没了"这一档。 */
  readonly alive?: ((pid: number) => boolean) | undefined;
  /** 发终止信号。注入同上——用例里不该去杀一个真进程。 */
  readonly terminate?: ((pid: number) => TerminateOutcome) | undefined;
  /** 起后台服务。注入是为了不在用例里真的把一整个运行时拉起来。 */
  readonly launch?: ((entry: HostEntry, home: string) => Promise<HostLaunchOutcome>) | undefined;
  readonly stopTimeoutMs?: number | undefined;
  readonly pollMs?: number | undefined;
  /**
   * 墙钟。注入是为了让健康判定测得出"心跳陈旧"那几档——那几档的输入之一就是"现在
   * 几点"，而固定墙钟 sleep 在本仓不算等待。
   */
  readonly now?: (() => number) | undefined;
}

function homeOf(deps: DaemonDeps): string {
  return resolveAgentHome({
    configured: resolveHome(deps.env, { homedir: deps.homedir }),
    env: deps.env,
    homedir: deps.homedir,
  });
}

function timeText(epochMs: number | null): string {
  return epochMs === null ? '暂无' : new Date(epochMs).toISOString();
}

/**
 * 现在有没有一个在跑的后台服务。
 *
 * **两件事都要成立**：记录在，且写下它的那个进程还在。只看记录的话，一次 `SIGKILL`
 * 或掉电留下的残骸会被报成"正在运行"——用户据此以为定时任务在跑，而机器上一个
 * 进程都没有。这是这条命令能犯的最贵的错。
 */
async function runningDaemon(
  paths: DaemonRecordPaths,
  deps: DaemonDeps,
): Promise<DaemonProcessFacts | null> {
  const facts = await readDaemonProcess(paths);
  if (facts === null) {
    return null;
  }
  return (deps.alive ?? processAlive)(facts.pid) ? facts : null;
}

/**
 * **这条命令的健康判定走的是与桌面宿主同一份判据**（`@topos/core/health`），
 * 探针在本进程里装一次（`readDaemonHealth`），不是从别处继承来的。
 *
 * **翻成给用户看的那句话同样只有一份**（`@topos/plugin-automation` 的
 * `automationHealthDetail`）：判据里没有句子，句子里有"定时任务"这个词，而 core 不
 * 认识它。两处各写一份的下场本仓已经见过——同一件事在屏幕上有两种说法。
 *
 * 不装它的话，这条命令只答得出"有没有一个活着的进程号"——而那与"定时任务到点会不会
 * 真的执行"会分叉：进程活蹦乱跳、端口连得上，调度早就不推进了。用户读到"正在运行"，
 * 而一整夜的任务一条都没跑。论证见 `topos-plugin-automation` design §4。
 */
function healthOf(deps: DaemonDeps, paths: DaemonRecordPaths): HealthVerdict {
  return readDaemonHealth(paths, {
    ...(deps.now === undefined ? {} : { nowEpochMs: deps.now() }),
    ...(deps.alive === undefined ? {} : { alive: deps.alive }),
  });
}

async function statusCommand(deps: DaemonDeps, paths: DaemonRecordPaths): Promise<number> {
  const running = await runningDaemon(paths, deps);
  const lines = [`状态：${running === null ? '未在运行' : '正在运行'}`];
  if (running !== null) {
    lines.push(`进程号：${String(running.pid)}`, `端口：${String(running.port)}`);
  }
  lines.push(`最近一次心跳：${timeText(await readLastHeartbeatAt(paths))}`);
  /*
   * **"运行情况"与上面那行"状态"不是同一个问题，所以各占一行。**
   *
   * 上面那行来自连接记录与进程号，答的是"有没有一个可以连、可以停的后台服务"，
   * 退出码也跟着它——这条命令的下游（`start` 的占位检查、脚本里的 `if`）认的就是它。
   * 这一行来自心跳记录，答的是"定时任务到点会不会真的执行"。
   */
  lines.push(`运行情况：${automationHealthDetail(healthOf(deps, paths))}`);
  if (running === null) {
    lines.push('请执行 topos daemon start 启动后台服务。');
  }
  deps.io.out(lines.join('\n'));
  return running === null ? EXIT_CODES.ERROR : EXIT_CODES.OK;
}

function occupiedRemedy(incumbent: DaemonProcessFacts): Remedy {
  return {
    what: `后台服务未启动：本机已有一个后台服务在运行（进程号 ${String(incumbent.pid)}）。`,
    why: '同一台机器上只允许运行一个后台服务；两个同时运行会让同一个定时任务被执行两次，运行记录也会分叉。',
    next: '如需查看它的运行情况，请执行 topos daemon status；如需停止它，请执行 topos daemon stop。',
  };
}

function launchFailedRemedy(detail: string): Remedy {
  return {
    what: `后台服务未启动：本次尝试启动没有成功（${detail}）。`,
    why: '未能找到或执行后台服务的程序文件，通常是安装不完整所致。',
    next: '请重新安装本产品；若您使用的是自定义安装位置，请将环境变量 TOPOS_HOST_ENTRY 设为后台服务程序的完整路径后重试。',
  };
}

/**
 * 起后台服务。
 *
 * **拉之前先看一眼有没有在跑的**，这是一次**尽力而为的检查，不是锁**：读完到拉起
 * 之间有一段窗口，两条命令同时敲下去仍然可能都通过。真正的互斥只能长在后台服务
 * 自己身上（它今天绑的是端口 0，内核每次给一个新的，因此**它今天没有互斥**）。
 * 这条欠账如实记在这里，不在这里放一把假锁——命令行这一侧的锁挡不住壳，
 * 而壳是直接执行宿主入口的，两把互不知情的锁比一把都没有更坏。
 */
async function startCommand(
  deps: DaemonDeps,
  paths: DaemonRecordPaths,
  home: string,
): Promise<number> {
  const incumbent = await runningDaemon(paths, deps);
  if (incumbent !== null) {
    deps.io.err(remedyText(occupiedRemedy(incumbent)));
    return EXIT_CODES.ERROR;
  }
  const launched = await (deps.launch ?? spawnHost)(hostEntryOf(deps.env), home);
  if (launched.ok) {
    return launched.code;
  }
  deps.io.err(remedyText(launchFailedRemedy(launched.detail)));
  return EXIT_CODES.ERROR;
}

/**
 * **驻留在前台**，三根管子都接过来。
 *
 * 这条命令的读者是人（或者平台的开机自启机制），不是壳——壳直接执行宿主入口，
 * 中间不再隔一层命令行。于是这里不做任何脱离父进程的动作：谁敲的这条命令，
 * 后台服务就跟着谁；`Ctrl-C` 走进程组广播，宿主自己接得住 `SIGINT`。
 */
function spawnHost(entry: HostEntry, home: string): Promise<HostLaunchOutcome> {
  const built = hostLaunchCommand(entry, home);
  return new Promise<HostLaunchOutcome>((resolve) => {
    /*
     * **`windowsHide` 不因为 `stdio: 'inherit'` 就可以省。**
     *
     * 在终端里敲这条命令时它确实是空转（子进程继承父进程那个控制台，没有新窗口可弹）。
     * 但这条命令的另一个调用者是**平台的开机自启机制**——Windows 的计划任务，而那条
     * 路上父进程可能一个控制台都没有，于是系统会给这个 console 子系统的程序分配一个，
     * 用户开机就看见一个不知从哪儿来的黑框杵在那儿。**后台服务恰恰是最不该弹窗的那类
     * 进程。** 而在 macOS 上开发的人一辈子看不到这个后果。
     */
    const child = spawn(built.program, [...built.args], {
      stdio: 'inherit',
      env: { ...process.env, ...built.env },
      windowsHide: true,
    });
    child.once('error', (error: Error) => {
      resolve({ ok: false, detail: error.message });
    });
    child.once('exit', (code, signal) => {
      resolve({ ok: true, code: code ?? (signal === null ? EXIT_CODES.ERROR : EXIT_CODES.OK) });
    });
  });
}

type StopKind = 'not-running' | 'stopped' | 'denied' | 'timeout';

interface StopResult {
  readonly kind: StopKind;
  readonly pid: number | null;
}

function sendTerm(pid: number): TerminateOutcome {
  try {
    process.kill(pid, 'SIGTERM');
    return 'sent';
  } catch (cause) {
    return (cause as NodeJS.ErrnoException).code === 'ESRCH' ? 'gone' : 'denied';
  }
}

function tick(ms: number): Promise<void> {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });
}

/**
 * 停一次。**发完信号要等它真的没了**——用户接着就可能 `start`，那时它还在就是
 * 一次假失败，而失败的理由（「已有一个在运行」）会把人指到完全相反的方向。
 *
 * **等不到就报等不到，不补第二刀。** 强杀会中断在途运行，并在只追加的运行记录里
 * 留下一条不完整的条目，而没有任何一处会说。
 */
async function requestStop(deps: DaemonDeps, paths: DaemonRecordPaths): Promise<StopResult> {
  const running = await runningDaemon(paths, deps);
  if (running === null) {
    return { kind: 'not-running', pid: null };
  }
  const outcome = (deps.terminate ?? sendTerm)(running.pid);
  if (outcome === 'denied') {
    return { kind: 'denied', pid: running.pid };
  }
  if (outcome === 'gone') {
    return { kind: 'stopped', pid: running.pid };
  }
  const alive = deps.alive ?? processAlive;
  const pollMs = deps.pollMs ?? DEFAULT_POLL_MS;
  const deadline = Date.now() + (deps.stopTimeoutMs ?? DEFAULT_STOP_TIMEOUT_MS);
  for (;;) {
    if (!alive(running.pid)) {
      return { kind: 'stopped', pid: running.pid };
    }
    if (Date.now() >= deadline) {
      return { kind: 'timeout', pid: running.pid };
    }
    await tick(pollMs);
  }
}

function stopRemedy(result: StopResult): Remedy {
  const pid = String(result.pid ?? 0);
  if (result.kind === 'timeout') {
    return {
      what: `后台服务未停止：已发送停止请求，它在等待时间内没有退出（进程号 ${pid}）。`,
      why: '本命令不会强制结束它——强制结束会中断正在执行的任务，并在运行记录里留下一条不完整的条目。',
      next: `请稍候后重新执行 topos daemon stop；若它始终不退出，请在系统的进程管理中结束进程号 ${pid}，然后执行 topos daemon start 重新启动。`,
    };
  }
  return {
    what: `后台服务未停止：无法向进程号 ${pid} 发送停止请求。`,
    why: '该进程号当前不属于本产品，通常意味着原先的后台服务已经退出，进程号被系统分配给了其他程序。',
    next: '请执行 topos daemon status 确认它的状态；若显示未在运行，可直接执行 topos daemon start 重新启动。',
  };
}

function reportStop(deps: DaemonDeps, result: StopResult): number {
  if (result.kind === 'not-running') {
    deps.io.out('后台服务当前未在运行。');
    return EXIT_CODES.OK;
  }
  if (result.kind === 'stopped') {
    deps.io.out('后台服务已停止。');
    return EXIT_CODES.OK;
  }
  deps.io.err(remedyText(stopRemedy(result)));
  return EXIT_CODES.ERROR;
}

async function uninstallCommand(deps: DaemonDeps, paths: DaemonRecordPaths): Promise<number> {
  /*
   * **先撤注册，再停服务。**
   *
   * 反过来的话，平台的自启机制（launchd `KeepAlive` / systemd `Restart=`）会在我们
   * 停掉它的那一刻立刻把它拉起来，接着我们再去撤注册——中间那一小段里机器上又跑起
   * 了一个我们刚说要卸掉的东西。
   */
  const registrar = deps.autostart ?? autostartRegistrarFor(deps.platform ?? process.platform);
  const revoked = await registrar.revoke();
  const stopCode = reportStop(deps, await requestStop(deps, paths));
  if (revoked.status === 'unavailable') {
    deps.io.err(
      remedyText({
        what: `开机自启注册未能撤销：${revoked.detail}`,
        why: '未撤销的注册项会在下次登录时重新启动后台服务，届时它会在您不知情的情况下继续执行定时任务。',
        next: '请在当前操作系统的启动项设置中移除本产品的后台服务，然后重新执行 topos daemon uninstall 确认。',
      }),
    );
    return EXIT_CODES.ERROR;
  }
  deps.io.out(revoked.status === 'revoked' ? '开机自启注册已撤销。' : revoked.detail);
  return stopCode;
}

export async function daemonCommand(action: DaemonAction, deps: DaemonDeps): Promise<number> {
  const home = homeOf(deps);
  const paths = daemonRecordPathsOf(home);
  if (action === 'start') {
    return startCommand(deps, paths, home);
  }
  if (action === 'status') {
    return statusCommand(deps, paths);
  }
  if (action === 'uninstall') {
    return uninstallCommand(deps, paths);
  }
  return reportStop(deps, await requestStop(deps, paths));
}

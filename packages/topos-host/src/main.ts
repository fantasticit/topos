import { stopAfterStartup } from './process-shutdown.js';
import { startConnectorServices } from './connectors/wiring.js';
import path, { resolve } from 'node:path';

import { createProcessContext, readBootstrap, type BootstrapDeps } from '@topos/core';
import {
  migrationBlocksOf,
  runPluginMigrations,
  startFilesystemPluginRuntimeHost,
  type PluginRuntimeCatalogEntry,
  type PluginRuntimeHost,
} from '@topos/plugin-runtime';
import { readDesktopConfig } from './desktop-config.js';
import { installPluginCatalog } from './plugin-catalog-rpc.js';

import {
  captureAutomationDowntime,
  startScheduleLoop,
  type ScheduleTimerSeam,
} from '@topos/plugin-automation/node';

import { createAutomationDispatch } from '@topos/plugin-automation/node/dispatch';
import { createManualRun } from '@topos/plugin-automation/node/manual-run';
import { startRunOutcomeWatcher } from '@topos/plugin-automation/node/outcome';
import {
  automationStoreFor,
  provideAutomationManualRun,
  provideAutomationDowntime,
  provideAutomationScheduler,
} from '@topos/plugin-automation/node/host-state';
import { createCapabilityStateTrace, readDisabledCapabilities } from './capability-state.js';
import { refreshPluginBackgroundServices } from './capability-rpc.js';
import { capabilityBlocksOf, capabilityEnabledSet } from './host-capabilities.js';
import { createBootstrapBook, type BootstrapBook } from './bootstrap-credential.js';
import { launcherIdentityOf } from './launcher-identity.js';
import { removeDaemonEndpoint } from './daemon-endpoint.js';
import { HostError } from './errors.js';
import {
  acquireSingleInstance,
  singleInstanceBusyMessage,
  type SingleInstanceHeld,
} from './single-instance.js';
export { daemonHeartbeatPath } from '@topos/core/health';
import { daemonHeartbeatPath } from '@topos/core/health';

import {
  automationSchedulerProbeFrom,
  captureStderr,
  createRotatingLog,
  readHealth,
  startHeartbeat,
  supervisionFromArgv,
  type HeartbeatController,
  type RotatingLog,
  type StderrLike,
} from './health/index.js';
import { ToposHost } from './host.js';
import type { HostOptions } from './host-options.js';
import { confirmKernelPlugin } from './kernel-trust.js';
import { daemonReadyLine, startListening, type ListeningHost } from './listen.js';
import { exitWhenParentPipeCloses, outliveParent } from './parent-watchdog.js';
import { sweepStaleTemporaries } from './stale-temp.js';
import { mintToken } from './token.js';
import { DEFAULT_USER_ID } from './types.js';

export interface StartupTarget {
  /** 数据根。 */
  readonly home: string;
  /** 用户目录名。 */
  readonly userId: string;
}

/**
 * 这次启动落在**哪个数据根、哪个用户目录**。
 *
 * ## 为什么要读引导文件
 *
 * 桌面壳起 sidecar 时**一个参数都不传**（`src-tauri/src/lib.rs` 的 `spawn_host`），
 * 于是此前 host 只会落到 `~/.topos`、用户名硬用 `local`。而用户在向导里把数据根
 * 设成了别处、用户名设成了自己的名字——**两端连目录都不是同一个**，桌面端打开
 * 是空的资料库、空的会话列表，尽管字节全在盘上。他看到的是"数据没了"。
 *
 * 引导文件（`<homedir>/.topos/home.json`）正是为这句话准备的，且它在
 * `@topos/core` 里，两个宿主读的是同一份实现。
 *
 * ## 优先级
 *
 * 命令行 > 环境变量 > 引导文件 > 内置默认，与命令行那边**逐条同义**：
 * 同一台机器上两个宿主对同一句话的理解必须一致，否则用户会遇到
 * 「命令行里看得见，桌面上看不见」。
 *
 * 抽成纯函数是为了让这套优先级测得出来——`startFromArgv` 会真的去开端口。
 */
export function resolveStartup(
  argv: readonly string[],
  env: Readonly<Record<string, string | undefined>>,
  deps?: BootstrapDeps,
): StartupTarget {
  const homedir = deps?.homedir ?? env.HOME ?? '.';
  /*
   * **数据根与用户名都跟着引导文件走。**
   *
   * 工作区一直是"共享"的——它们都在 `<home>/users/<userId>/workspaces/` 底下。
   * 共享失效只因为这两个坐标里的**任何一个**分叉，而此前分叉的正是 `userId`：
   * 命令行读 `cli/config.json`，桌面端读 `desktop/config.json`，两边各设各的，
   * 于是同一台机器上出现两个用户目录，命令行里建的工作区在桌面端一个都看不见，
   * 且界面上没有任何东西说得出这件事。
   *
   * **这与"桌面端的配置和命令行解耦"不矛盾**：解耦的是**当前选中哪个工作区**
   * （那个仍记在 `desktop/config.json` 里，各记各的），不是"我是谁"。同一个人
   * 在两个客户端里当然是同一个人。
   *
   * 桌面端自己的配置仍垫在引导文件之下：老版本在那里写过 `user` 的机器，
   * 升级之后不该突然换一个用户目录、把工作区全弄丢。
   */
  const bootstrap = readBootstrap(deps);
  const home =
    flag(argv, '--home') ??
    nonBlank(env.TOPOS_HOME) ??
    nonBlank(bootstrap.home) ??
    resolve(homedir, '.topos');
  return {
    home,
    userId:
      flag(argv, '--user') ??
      nonBlank(env.TOPOS_USER) ??
      nonBlank(bootstrap.user) ??
      readDesktopConfig(home).user ??
      DEFAULT_USER_ID,
  };
}

/**
 * 收场：**停止收连接 → 还锁 → 拆运行时**，顺序不能换。
 *
 * 先关监听再还锁：反过来的话，一个刚进来的 `session.submit` 会在还锁之后
 * 重新取一把，而进程随即退出——那把锁就留在了盘上，冒充"上次崩了"。
 *
 * 还锁这一步是**信噪比**的事，不是正确性：死持有者已经能被接管（`session-lock.ts`
 * 的存活性判定），所以不还锁也不会把会话锁死。但接管会往 stderr 留一行痕，
 * 而那是桌面端 sidecar 崩掉之后唯一剩下的线索——正常重启也留下同一行，
 * 它就每天出现几十次，真正的崩溃淹在里面。**留在盘上的锁，才说明上次不是正常退出。**
 *
 * 抽成转出的函数是为了让"这条线真的接上了"测得出来：`startFromArgv` 会真的去开端口。
 */
/**
 * 已经在收场（或收完）的那些。**幂等靠它**。
 *
 * 三条路会同时触发收场：壳没了、`SIGTERM`、`SIGINT`。没有这道闸时第二次
 * `server.close()` 会带 `ERR_SERVER_NOT_RUNNING` 回来，而调用点是
 * `void shutdownHost(...).then(...)`——一个无人处理的 rejection，Node 22 对此的
 * 反应是打堆栈加非零退出。开发期 Ctrl-C 按两下就能撞到，而日志看起来像一次崩溃。
 */
const shuttingDown = new WeakMap<object, Promise<void>>();

export async function shutdownHost(parts: {
  readonly host: Pick<ToposHost, 'releaseSessionLocks' | 'dispose'> &
    Partial<Pick<ToposHost, 'closeExternalAgents'>>;
  readonly listening: Pick<ListeningHost, 'close'>;
  /**
   * 心跳停表。**必须排在释放会话锁之后**，理由见下面实现处那段。
   * 不给即没有——命令行与用例这一路上没有后台服务这回事。
   */
  readonly heartbeat?: Pick<HeartbeatController, 'stop'> | undefined;
  /** 把盘上那份端点记录带走。同样不给即没有。 */
  readonly endpoint?: (() => Promise<void>) | undefined;
}): Promise<void> {
  const started = shuttingDown.get(parts.host);
  if (started !== undefined) {
    return started;
  }
  const running = (async () => {
    await parts.listening.close();
    await parts.host.closeExternalAgents?.();
    await parts.host.releaseSessionLocks();
    /*
     * **心跳停在还锁之后。**
     *
     * 停表会往心跳文件里写一份 `lifecycle: 'closed'` 的终局记录（**不删文件**，理由写在
     * 下面 `captureAutomationDowntime` 那一段），而那份记录的意思就是"它没在跑"。排在
     * 还锁之前的话，那段窗口里读方看到的是一个已经收了场的服务、**却仍然握着一把 pid
     * 活着的会话锁**——那正是 `parent-watchdog.ts` 里那个最难查的孤儿形态换了个主语，
     * 且这一次是我们自己造的。
     */
    parts.heartbeat?.stop();
    parts.host.dispose();
    /*
     * 端点记录排在最后：删文件是可能抛的动作（权限、IO），而任何可能抛的东西都不许
     * 排在还锁前面——还不掉的锁会冒充"上次崩了"。删不掉也不至于把客户端引到一个死端口，
     * 那份记录自己带着"写它的进程还在不在"这条陈旧判定。
     */
    await parts.endpoint?.();
  })();
  shuttingDown.set(parts.host, running);
  return running;
}

/**
 * 壳真正用得上的那条**关停通道**：stdin 上的一行 `shutdown`。
 *
 * 信号那条路在打包应用里走不到——Rust 的 `Child::kill()` 在 Unix 上是 `SIGKILL`、
 * 在 Windows 上是 `TerminateProcess`，两者都不可捕获。于是用户每一次正常关窗
 * sidecar 都被硬杀，锁一把都不还，而下一次启动会把它们当成"上次崩了"。
 *
 * 用一行文本而不是信号，是因为它**两个平台一样**：Windows 上没有可捕获的
 * `SIGTERM`，而 stdin 是壳本来就握着的那根管子。
 */
export function watchShutdownLine(input: NodeJS.ReadableStream, onShutdown: () => void): void {
  let fired = false;
  let buffer = '';
  input.setEncoding?.('utf8');
  input.on('data', (chunk: string | Buffer) => {
    buffer += typeof chunk === 'string' ? chunk : chunk.toString('utf8');
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    if (fired || !lines.some((line) => line.trim() === 'shutdown')) {
      return;
    }
    fired = true;
    onShutdown();
  });
}

/**
 * 桌面宿主的**组合根那一行**：这里是内核级插件的确认通道被接上的唯一位置。
 *
 * ## 为什么注入的不是"弹个窗等用户答"
 *
 * 这个进程起来的那一刻**一个客户端都还没连上**——daemon 化之后这一条只会更强：
 * 开机自启那一路上，它起来时用户可能连应用都没打开。此刻没有人可问；而阻塞着等
 * 第一个客户端会把启动挂在一个**可能永远不发生**的事件上。
 *
 * 于是这条通道是「**兑现一次已经点过的头**」：用户在插件页上按下批准之后，
 * `plugin.kernel.approve` 记下"哪个 id、哪一份摘要"并当场再装一轮，装配走到授信闸
 * 时这条通道把那次点头兑现掉。没有对应的一次批准就是 `false`——**拒绝是默认**。
 * 完整的三条时序裁决与理由写在 `kernel-trust.ts` 的文件头。
 *
 * **它刻意不是 agent 的 `ask`**：那条通道要等一次运行的应答通道建起来才存在，
 * 而插件加载必须在造 agent 之前；更根本的是这道闸防的正是"模型给自己装了个插件"。
 *
 * 抽成转出的函数是为了让"这条线真的接上了"测得出来——`startFromArgv` 会真的去开端口。
 */
export type DesktopHostOptions = Pick<HostOptions, 'officePreview' | 'pluginContributions'> & {
  readonly pluginCatalog?: readonly PluginRuntimeCatalogEntry[];
};

export function createDesktopHost(
  target: StartupTarget,
  options: DesktopHostOptions = {},
): ToposHost {
  const host: ToposHost = new ToposHost({
    home: target.home,
    userId: target.userId,
    ...(options.officePreview === undefined ? {} : { officePreview: options.officePreview }),
    ...(options.pluginContributions === undefined
      ? {}
      : { pluginContributions: options.pluginContributions }),
    // 闭包里取 `host`：它在这个箭头被调用时早已赋值（装配是惰性的，见 `kernel-plugins.ts`）。
    pluginTrust: (request) => confirmKernelPlugin(host, request),
  });
  if (options.pluginCatalog !== undefined) {
    installPluginCatalog(host, options.pluginCatalog);
  }
  return host;
}

/**
 * 排障日志的落点。**在数据根之下**——用户备份数据根时它跟着走，而系统临时目录
 * 会在重启时被清掉，恰好清掉的是"上一次它是怎么没的"。
 */
export function daemonLogPath(home: string): string {
  return path.join(home, 'logs', 'daemon.log');
}

/**
 * 调度主循环多久推进一次。
 *
 * **这个数的主人是 §5**（「每个 tick 按墙钟重新判」那条主循环），本块只是把它写进心跳
 * 记录里供读方判陈旧——`@topos/core` 的 `health/record.ts` 明写"两个间隔也写进记录"，
 * 为的是升级期间新壳读旧 daemon 的心跳时不必自己存一份常量。§5 落地时把值挪过去，
 * 这里跟着引。
 */
export const DAEMON_SCHEDULE_TICK_MS = 30_000;

export interface DaemonOptions {
  /** 落哪个数据根、哪个用户目录。不给就按 `resolveStartup` 的优先级解析。 */
  readonly target?: StartupTarget | undefined;
  readonly argv?: readonly string[] | undefined;
  /**
   * **起这个进程的那份入口脚本**。不给就是 `process.argv[1]`。
   *
   * 它原样记进端点记录（`DaemonEndpoint.launcher`），壳靠它判"跑着的这个后台服务
   * 是不是我这一版"——壳退出时它刻意活下来，而此前壳会复用任何一个够得着的实例，
   * 于是换了新包之后界面连的仍是旧后台服务，且没有一处说得出这件事。
   *
   * 收成一格是为了**测得出记录里到底写了什么**：读 `process.argv` 的那一版，
   * 用例只能验证"它写了本次测试进程的入口"，而那与产线上要比对的东西毫无关系。
   */
  readonly entry?: string | undefined;
  readonly env?: Readonly<Record<string, string | undefined>> | undefined;
  /** 墙钟。注入，心跳与健康判据共用同一份读数。 */
  readonly now?: (() => number) | undefined;
  readonly beatIntervalMs?: number | undefined;
  readonly scheduleIntervalMs?: number | undefined;
  /**
   * 调度主循环的起搏器。**注入只为用例**——固定墙钟 sleep 在本仓不算等待，而这一块
   * 全部的语义都在"第几拍发生了什么"上（与 `HeartbeatTimerSeam` 同一条理由）。
   */
  readonly scheduleTimer?: ScheduleTimerSeam | undefined;
  /** 排障日志。不给就在 {@link daemonLogPath} 上开一份轮转的。 */
  readonly log?: RotatingLog | undefined;
  /**
   * 被接管的那条 stderr。注入只为用例——不许让用例去劫持进程真正的 stderr。
   *
   * 就绪通知也走它（见 `daemonReadyLine` 的落点），因此**只有这一条注入口**：
   * 两条各注一个，用例就得同时盯两处，而其中一处漏了不会有任何一处报错。
   */
  readonly stderr?: StderrLike | undefined;
  /** 显式受限的 Office 预览转换器；不给即不启用 Office 派生预览。 */
  readonly officePreview?: HostOptions['officePreview'];
  /** 独立的 bundled plugin-catalog 根；不给即只发现用户安装目录。 */
  readonly pluginCatalogRoot?: string | undefined;
  /** 已由嵌入方验证的目录快照；测试与嵌入宿主可替代文件系统发现结果。 */
  readonly pluginCatalog?: readonly PluginRuntimeCatalogEntry[] | undefined;
}

export interface DaemonHandle {
  readonly host: ToposHost;
  readonly plugins: PluginRuntimeHost;
  readonly listening: ListeningHost;
  readonly heartbeat: HeartbeatController;
  /*
   * **这里从前挂着一个 `markScheduled()` 转发，已经收掉。**
   *
   * 真正的 Wire 在 `startDaemon()` 里（调度主循环的 `onRoundComplete`）。留在句柄上的
   * 那个同名转发唯一的调用者是一条用例，而隔壁 `test/automation/loop-wire.test.ts`
   * 的文件头明写「本文件的断言一律不许自己调 `daemon.markScheduled()`：那正是被冒充掉
   * 的那一步」——**一个生产类型上挂着一个专供"冒充产线"的口子，而另一份用例在文档里
   * 禁止用它**。要驱动心跳的那一格，用例走 `handle.heartbeat.markScheduled()`：
   * 那是心跳自己的方法，读起来就知道这一步是用例替产线做的。
   */
  /** 收场。幂等。 */
  stop(): Promise<void>;
}

/**
 * **把后台服务装起来**：日志 → 不随父进程退出 → 宿主 → 监听 → 引导凭据 → 心跳 → 探针。
 *
 * 这七步的先后一条都不是随手排的，各自的理由写在下面各步上。抽成一个不碰信号、不碰
 * stdin、不调 `process.exit` 的函数，是为了让这七步**测得出来**——`startFromArgv`
 * 里剩下的那点东西全是进程级副作用，那种代码在用例里只会互相打架。
 */
export async function startDaemon(options: DaemonOptions = {}): Promise<DaemonHandle> {
  const argv = options.argv ?? [];
  const target = options.target ?? resolveStartup(argv, options.env ?? process.env);
  /*
   * **第一步就是日志。**
   *
   * 壳不再 spawn 它之后，`forward_stderr` → `sidecar.log` 那条线整根断掉，而断掉之后
   * 没有任何一处会说（写 stderr 这个动作本身永远不报错）。丢的东西逐条数得出来，
   * 且全是排障时仅剩的线索：强制接管留痕、交还锁失败、**已 listening 之后的监听出错**
   * ——最后那条是"服务停了、进程还活着"，界面永远停在"连接中"。
   *
   * 排在建宿主之前，是因为起不来的那一段（插件装配失败、端口绑不上）同样要有落点。
   */
  const log = options.log ?? createRotatingLog({ path: daemonLogPath(target.home) });
  const stderr = options.stderr ?? process.stderr;
  const stopCapture = captureStderr({ log, stream: stderr });
  /*
   * **收场阶梯。** 装配每往前一步就把它的撤销压进来，出岔子时倒着全跑一遍。
   *
   * 从前这里只有一个 `try` 包着 `startListening` 那一行，而它**之后**还有四步
   * （`arm()`、心跳、探针、调度循环）一个清理路径都没有。`startDaemon` 是转出去的
   * 公开 API（`topos daemon start` 在同一进程里调它），那条路上抛出去会留下：锁没还、
   * HTTP 面还在监听、宿主没 dispose、`process.stderr` 被 `captureStderr` 永久劫持、
   * 轮转日志没关——**而下一次启动会撞上一把没有主人的锁**。
   */
  const unwind = createUnwind();
  const stopLogging = (): void => {
    stopCapture();
    log.close();
  };
  unwind.push(stopLogging);
  /*
   * **第二步是抢单实例锁，排在这个进程往盘上写第一个字节之前。**（§1.2）
   *
   * 顺序是这一整块的要害。`arm()` 那次落盘走 `writeDaemonEndpoint` → `writeFileAtomic`，
   * 而那条路是**无条件覆盖**（`DocStore` 自己也明写「后写胜」）——它保证的是"读不到
   * 半截"，不是"只有一个写者能赢"。取锁排在写记录之后的话，输的那个**在发现自己输了
   * 之前就已经把赢家的记录盖掉了**：盘上留着一个死端口和一份没有主人的引导凭据，
   * 壳照着它连过去必然失败，而先起的那个仍握着会话锁、仍在执行定时任务、仍在消耗配额，
   * 却没有任何一处看得见它。**互斥必须发生在第一次落盘之前，不是落盘的时候。**
   *
   * 排在日志之后，是因为抢不到这件事本身要有落点：那一行是事后唯一说得出
   * "它为什么没起来"的东西。
   */
  const lock = await holdSingleInstance(target.home, stderr, () => unwind.run());
  /*
   * **第三步：扫掉上一次没写完的原子写留下的中间文件。**
   *
   * 排在抢到锁之后、本进程往盘上写第一个字节之前：锁在手才说明此刻没有第二个后台
   * 服务，还留着的中间文件按定义都没有主人；抢锁之前扫就是在删别人正在写的那个。
   * 整段理由（连同那两个文件里躺着完整引导凭据这件事）写在 `stale-temp.ts` 的文件头。
   */
  unwind.push(() => lock.release());
  try {
    const swept = await sweepStaleTemporaries(target.home);
    if (swept.length > 0) {
      try {
        stderr.write(
          `[topos-host] 清理了 ${String(swept.length)} 个上次未写完的中间文件——` +
            '说明上一次后台服务不是正常退出的。\n',
        );
      } catch {
        // 同下面那条：一行排障日志写不下来，不该把启动打断（`health/log.ts` 那条原则）。
      }
    }
    // **锁也得还**：不还的话这个数据根下一次启动会撞上一把没有主人的锁，
    // 而它的持有者已经不在了——那正是端口这条路唯一不该出现的形态。
    /*
     * **壳退出时本进程必须活下来**（§2.2）。理由与它挡住的那两条死法写在
     * `parent-watchdog.ts` 的文件头上。这一步不依赖任何别的东西，越早越好。
     */
    const restoreRoot = outliveParent(argv);
    unwind.push(restoreRoot);
    const catalogRoot =
      options.pluginCatalogRoot ?? nonBlank(options.env?.TOPOS_PLUGIN_CATALOG_ROOT);
    const plugins = await startFilesystemPluginRuntimeHost({
      ...(catalogRoot === undefined ? {} : { bundledRoot: catalogRoot }),
      installedRoot: path.join(target.home, 'plugins'),
      beforeActivation: async (catalog) => {
        const migrationContext = createProcessContext({ home: target.home });
        try {
          return migrationBlocksOf(await runPluginMigrations(migrationContext.docs, catalog));
        } finally {
          migrationContext.dispose();
        }
      },
    });
    const hostRef: { current?: ToposHost } = {};
    unwind.push(async () => {
      await hostRef.current?.closePluginBackgroundServices();
      await plugins.revoke();
      hostRef.current?.dispose();
    });
    const host = createDesktopHost(target, {
      ...(options.officePreview === undefined ? {} : { officePreview: options.officePreview }),
      pluginContributions: plugins.registry,
      pluginCatalog: options.pluginCatalog ?? plugins.catalog,
    });
    hostRef.current = host;
    await refreshPluginBackgroundServices(host);
    return await wireDaemon({
      options,
      target,
      argv,
      host,
      plugins,
      lock,
      restoreRoot,
      stderr,
      unwind,
      stopLogging,
    });
  } catch (error: unknown) {
    /*
     * **失败也要在日志里留下一行**，而且要赶在 `unwind.run()` 之前——那条阶梯里有
     * 一步是撤掉 stderr 的接管、关掉轮转日志，之后再写就进不去了。
     *
     * 就绪通知挪到 `wireDaemon` 最后一行之后，装到一半死掉的这一路**一行 stderr 都
     * 没写过**；而轮转日志是写第一行时才落盘的，于是 `logs/daemon.log` 压根不会被
     * 创建——"它起到哪一步了"这条线索整个没了，而这一轮往那份日志里新接的每一条
     * 出口都默认它存在。这一行是那条路上唯一的痕。
     */
    /*
     * **写不下来不许挡住回滚。** 这一行此刻走的是 `captureStderr` 打过补丁的 `write`：
     * 抄进日志那半永不抛（`log.ts` 内部兜住了），但转出去那半是真实的流，而这条路上
     * EPIPE 不是学术假设——`outliveParent` 的整个前提就是"壳可以先没"。它一抛，
     * `unwind.run()` 就不跑：锁不还、端口还在监听、宿主没 dispose，正是这套阶梯存在
     * 的全部理由。原则与 `health/log.ts` 那条逐字相同：不许因为日志写不下来而把服务
     * 打死，这里是不许因为它而漏掉一次回滚。
     */
    try {
      stderr.write(`[topos-host] 后台服务启动失败，已回滚本次装配：${String(error)}\n`);
    } catch {
      // 故意吞掉：这一行是排障用的加法，不是回滚的前提。
    }
    await unwind.run();
    throw error;
  }
}

/**
 * 「定时任务」这一块此刻开着吗——**调度循环每一拍问一次**（`design.md` §7.3）。
 *
 * 判定放在循环之外（比如起循环之前算一次）的后果很具体：用户在界面上关掉之后
 * **任务照跑到下次重启后台服务为止**，而那一页写着"已停用"——"停用后已建任务不执行"
 * 就成了一句空话。读的是与工具表、命令面同一处判定（`capabilityEnabledSet`），
 * 不是另写一个"automation 关没关"：两份判定迟早对同一次拨动给出不同答案，而分歧不报错。
 *
 * ## 那份偏好读不回来时的那条痕，去重在这一侧做
 *
 * `readDisabledCapabilities` 自己兜住了坏文档（退回"没关过"并留一行痕），于是这个
 * 闭包**不会抛**——循环内部那个去重器（`createSwitchReporter`）在这条路上根本走不到。
 * 而这里是**每 30 秒一次**的：不去重就是一天 2880 行，正好把这一轮新接进同一份日志的
 * 那几条出口（调度器探针、心跳落盘、调度出错）全挤没。
 *
 * 每一拍都把"这次读成功了没有"交给同一个留痕器（`undefined` 即成功），于是坏→好→
 * 又坏的第二次仍然说得出来。
 */
function automationEnabledProbe(host: ToposHost, stderr: StderrLike): () => Promise<boolean> {
  const trace = createCapabilityStateTrace((line) => stderr.write(line));
  return async () => {
    let failure: string | undefined;
    const disabled = await readDisabledCapabilities(host.process.docs, (line) => {
      failure = line;
    });
    trace(failure);
    return capabilityEnabledSet({
      blocks: capabilityBlocksOf(host),
      env: host.env,
      disabled,
    }).has('automation');
  };
}

async function connectorsEnabledAtStart(host: ToposHost, stderr: StderrLike): Promise<boolean> {
  const disabled = await readDisabledCapabilities(host.process.docs, (line) => {
    stderr.write(line);
  });
  return capabilityEnabledSet({
    blocks: capabilityBlocksOf(host),
    env: host.env,
    disabled,
  }).has('connectors');
}

async function startConnectors(
  host: ToposHost,
  stderr: StderrLike,
  unwind: Unwind,
): Promise<UnwindStep> {
  const stop = await startConnectorServices(host, await connectorsEnabledAtStart(host, stderr));
  unwind.push(stop);
  return stop;
}

/** 装配到一半出岔子时要倒着做的那些。 */
type UnwindStep = () => void | Promise<void>;

interface Unwind {
  push(step: UnwindStep): void;
  /**
   * 倒着跑一遍，**每一步各自兜住**：清理路上一步失败不许挡住后面那些。
   *
   * 幂等：跑过一次之后阶梯就空了，再调是空操作（`holdSingleInstance` 抢不到锁时会
   * 调它一次，而那条路随后就抛出去了）。
   */
  run(): Promise<void>;
}

function createUnwind(): Unwind {
  const steps: UnwindStep[] = [];
  return {
    push: (step) => steps.push(step),
    run: async () => {
      for (const step of steps.splice(0).reverse()) {
        try {
          await step();
        } catch {
          // 清理路上没有第二个人接手：吞掉这一步，继续往下拆。
        }
      }
    },
  };
}

interface WiringParts {
  readonly options: DaemonOptions;
  readonly target: StartupTarget;
  readonly argv: readonly string[];
  readonly host: ToposHost;
  readonly plugins: PluginRuntimeHost;
  readonly lock: SingleInstanceHeld;
  readonly restoreRoot: () => void;
  readonly stderr: StderrLike;
  readonly unwind: Unwind;
  /** 阶梯最底下那一步：撤销 stderr 接管并关掉轮转日志。**收场时最后一个跑。** */
  readonly stopLogging: () => void;
}

function wireManualRun(
  host: ToposHost,
  dispatch: Parameters<typeof createManualRun>[0]['dispatch'],
  now: () => number,
  enabled: () => boolean | Promise<boolean>,
  unwind: Unwind,
): void {
  const store = automationStoreFor(host);
  unwind.push(provideAutomationManualRun(host, createManualRun({ store, dispatch, now, enabled })));
}

/**
 * 探针 → 监听 → 引导凭据 → 心跳 → 结局盯梢 → 调度循环 → 就绪通知。
 *
 * **每一步都把自己的撤销压进阶梯**：这一段里任何一处抛出去，调用方会倒着拆干净。
 * 「每一步」是字面意思——差一步都不成立，理由写在调度循环那一步的压栈处。
 *
 * 两头那两步的位置各自有理由，都写在实现处：探针排在开端口之前（否则那段窗口里
 * `automation.list` 会说一句"本进程没有后台服务"，而它够得着界面），就绪通知排在
 * 最后一行（否则"可以来连了"这句话在四件东西还没装上时就发出去了）。
 */
async function wireDaemon(parts: WiringParts): Promise<DaemonHandle> {
  const { options, target, argv, host, plugins, lock, restoreRoot, stderr, unwind } = parts;
  const now = options.now ?? Date.now;
  /*
   * **探针排在开端口之前，第一件事就是它。**
   *
   * 它只读心跳文件，不依赖 listener、不依赖心跳的写方，因此这一行想排多早就能排多早
   * ——而排晚一格是有代价的：从 `startListening` 到装上探针那段窗口里，`automation.list`
   * 走的是 `resolveSchedulerStatus(undefined)`，也就是「本进程压根没有后台服务这东西」。
   * 那句话**够得着界面**，而且它是假的：后台服务正在这个进程里往起装。
   *
   * 装早了它会答什么？读到的是**上一次**留下的心跳（或者一个都没有），于是那一档是
   * `stopped`——"此刻还没在跑"。那句话在这一刻是**真的**，几毫秒后自己就会变成
   * `running`。用一句转瞬即逝的真话换掉一句一直是假的内部状态，这笔换算没有第二种答案。
   */
  const revokeProbe = provideAutomationScheduler(
    host,
    automationSchedulerProbeFrom(() =>
      readHealth({ path: daemonHeartbeatPath(target.home), nowEpochMs: now() }),
    ),
  );
  unwind.push(revokeProbe);
  const token = mintToken();
  /*
   * **取值函数先给出去，账本等端口绑定完才造得出来。** 账本要把端口写进盘上那份记录，
   * 而端口是 `startListening` 返回的；传实例就得先绑端口、再造账本、再回头塞进来，
   * 而"塞进来"之前服务器已经在收连接了。
   */
  const holder: { book?: BootstrapBook } = {};
  const listening: ListeningHost = await startListening({
    host,
    token,
    bootstrap: () => holder.book,
  });
  unwind.push(() => listening.close());
  /*
   * **arm() 排在就绪通知之前。** `arm()` 落地之前盘上那份记录里没有可兑的凭据，
   * 而壳看到就绪通知的下一件事就是去读它。顺序写反的现象是壳第一次连接必然失败，
   * 且失败的样子与"被抢先兑走"一模一样——把整条一次性凭据裁决买到的那次真警报，
   * 变成一条每次启动都响的假警报。
   */
  /*
   * **起我的是哪一份**：壳拿它判版本漂移（`launcher-identity.ts`）。观测一次就够，
   * 一个进程的入口在它的寿命里不会变。
   */
  const launcher = await launcherIdentityOf(options.entry ?? process.argv[1]);
  const book = createBootstrapBook({
    home: target.home,
    address: listening.address,
    port: listening.port,
    sessionCredential: token,
    ...(launcher === undefined ? {} : { launcher }),
    /*
     * **落盘失败在这里出去，而不是变成一个无人处理的 rejection。**
     *
     * 那本账的三个方法全是被 `void book.xxx()` 调的（`listen.ts` 的握手回调与一条
     * socket 的 `'close'` 监听器），没有一处接得住。写满盘的用户关一次窗口就足以
     * 让后台服务当场死掉——而"关掉应用之后定时任务继续跑"正是这一整块存在的理由。
     *
     * 写**注入的**那条 stderr，不是 `process.stderr`：注入的这条已经被
     * `captureStderr` 接进排障日志，而用例看得见它。
     */
    onError: (error: unknown) => {
      stderr.write(`[topos-host] 接入凭证落盘失败：${String(error)}\n`);
    },
  });
  holder.book = book;
  // 起不来时把盘上那份记录带走：留一份指着死端口、还带着可兑凭据的记录，
  // 下一个客户端会照着它连过去，而那个端口上没有任何人。
  unwind.push(() => removeDaemonEndpoint(target.home));
  await book.arm();
  /*
   * 「上一次运行到哪」**必须在本次心跳盖掉那份文件之前问**，所以这一行排在
   * `startHeartbeat` 前面，不是随手放的。
   *
   * `startHeartbeat` 起来就先写一拍（见下），而 `automation.list` 发生在那之后很久。
   * 把读盘推迟到那时候，读到的永远是"刚刚"——错过次数恒为 0，一次都报不出来，
   * 且**沿途不会有任何一处报错**。`captureAutomationDowntime` 在被调的这一刻就把
   * 读数冻住，正是为了这个。
   *
   * **正常退出与异常退出这两路它都答得出。** 从前答不出前者：正常收场会把心跳文件
   * 删掉，而本轮恰恰把正常收场变成了关窗的默认路径——用户每关一次应用，起点就没了。
   * 现在 `stop()` 留下一份 `lifecycle: 'closed'` 的终局记录，`beatEpochMs` 就是收场
   * 那一刻（`@topos/core` 的 `health/record.ts`），比最后一拍更近；`absent` 与 `exited`
   * 改由那一格区分，不再靠"文件在不在"推断。
   */
  unwind.push(provideAutomationDowntime(host, captureAutomationDowntime(target.home)));
  /*
   * 心跳起在**取到单实例锁之后**（清单上写的就是这个）。
   *
   * 这一条从前是句空话：那时没有任何互斥，离它最近的一件事只是"服务端口绑成功"，
   * 而那个端口是 0——内核每次给一个新的，绑成功不构成任何排他性。现在锁在
   * `holdSingleInstance` 那一行真的拿到了，这句话才成立：心跳记录说"它在运行"，
   * 而"它"只可能有一个。
   */
  const heartbeat = startHeartbeat({
    path: daemonHeartbeatPath(target.home),
    pid: process.pid,
    /*
     * **写方永远不写 `unknown`**——那一档只属于读方（心跳读不出来时，监管方式同样
     * 无从谈起）。`supervisionFromArgv` 今天只答两档，但它的返回类型是宽的那一个；
     * 这里收窄一次而不是断言，是因为断言会在那个函数将来真的答出 `unknown` 时，
     * 静默写出一份读方判不出监管方式的心跳。
     */
    supervision: supervisionFromArgv(argv) === 'platform' ? 'platform' : 'on-demand',
    now,
    scheduleIntervalMs: options.scheduleIntervalMs ?? DAEMON_SCHEDULE_TICK_MS,
    ...(options.beatIntervalMs === undefined ? {} : { beatIntervalMs: options.beatIntervalMs }),
    /*
     * **写注入的那条 stderr，不是 `process.stderr`。** 同一个函数里另外四处写的都是
     * 注入的那条；这一处漏了的后果是心跳落盘失败**用例看不见**，也不进轮转日志——
     * 而"心跳写不下去"恰恰是排障时最想知道的那类事实之一。
     */
    onError: (error: unknown) => {
      stderr.write(`[topos-host] 心跳落盘失败：${String(error)}\n`);
    },
  });
  unwind.push(() => {
    heartbeat.stop();
  });
  /*
   * **调度主循环。这里就是本块的 Wire。**
   *
   * 在这一行之前，`evaluateSchedule()` 唯一的生产调用者是 `automation-rpc.ts`，而那里
   * 只取 `next` 给界面显示"下次运行时间"；`markScheduled()` 全仓零生产调用者。于是
   * 后台服务起来 `3 × DAEMON_SCHEDULE_TICK_MS` 之后必然、且永久地把自己报成
   * `schedule-stale`——一条对不上真实原因的指引（它叫用户重开应用，而重开改变不了
   * 任何事，因为压根没有东西在推进调度）。
   *
   * **起在探针之后**：探针读的是心跳文件，而循环要往那份记录里推进
   * `lastScheduledEpochMs`。顺序反过来不会出错，但读起来像是探针依赖循环，而事实相反。
   */
  const stopConnectors = await startConnectors(host, stderr, unwind);
  const automation = automationStoreFor(host);
  /*
   * **运行结局的回写。**
   *
   * 没有它的话运行记录最多停在 `claimed`（"已提交"），`succeeded` 这一档在生产路径上
   * 零写入者——「运行记录」那一页永远只显示"已交付"，一条连着一周每次都失败的任务
   * 与一条每次都成功的任务在界面上长得一模一样。
   */
  const outcomes = startRunOutcomeWatcher({
    subscribe: (listener) => host.onEnvelope(listener),
    store: automation,
    onError: (error: unknown) => {
      stderr.write(`[topos-host] 定时任务结局落盘失败：${String(error)}\n`);
    },
  });
  const automationDispatch = createAutomationDispatch(host, outcomes);
  const automationEnabled = automationEnabledProbe(host, stderr);
  wireManualRun(host, automationDispatch, now, automationEnabled, unwind);
  const loop = startScheduleLoop({
    store: automation,
    now,
    /*
     * **出示单实例锁才起得来循环**（`topos-plugin-automation` design §6.1）。
     *
     * 这一格是必填的，而且要的是句柄本身而不是一个布尔——「只在宿主组合根装循环」
     * 是一句**约定**，装配文件少想一步就破，而破了之后本仓没有 CI 门禁挡着；
     * 「只有持有锁的那个进程才起得来」是构造，破不了。
     *
     * 为什么这条要紧：`claimRun` 的"同一个窗口只认领得到一次"靠的是**进程内**串行
     * 队列（`store.ts` 文件头第二条）。两个进程同时跑循环时同一个窗口会被认领两次、
     * 任务跑两遍，**而沿途没有任何一处会报错**。
     *
     * `lock` 就是上面 `holdSingleInstance` 拿到的那一把，同一个 `wireDaemon` 作用域里。
     */
    lock,
    dispatch: automationDispatch,
    tickIntervalMs: options.scheduleIntervalMs ?? DAEMON_SCHEDULE_TICK_MS,
    ...(options.scheduleTimer === undefined ? {} : { schedule: options.scheduleTimer }),
    // 见 {@link automationEnabledProbe}：每拍一次，且那条痕要去重。
    enabled: automationEnabled,
    onRoundComplete: () => heartbeat.markScheduled(),
    onError: (error: unknown) => stderr.write(`[topos-host] 定时任务调度出错：${String(error)}\n`),
  });
  /*
   * **循环也得进拆解阶梯。**
   *
   * `ScheduleLoopLock` 那道闸是**时间性的**，而它只落在 t0：`assertHolding` 在起循环
   * 的那一刻跑一次，此后没有任何东西再问一遍"锁还在我手里吗"。而还锁那一步
   * （`unwind.push(() => lock.release())`）在 `startDaemon` 里、早在这一行之前就压进
   * 阶梯了——于是这一行之后任何一处抛出去，阶梯会把锁还掉、把宿主拆掉，**唯独把循环
   * 留在那里转**：一个握不着锁、却仍在认领窗口、仍在起运行的循环。
   *
   * 今天它没出事只是因为这一行之后只剩一句就绪通知，而 `wireDaemon` 的整个设计前提
   * 是"这一段里任何一处抛出去，调用方会倒着拆干净"。差一步就不成立的前提不叫前提。
   */
  unwind.push(() => {
    loop.stop();
  });
  /*
   * **就绪通知排在最后一行，走 stderr，stdout 上一个字节都不写。**
   *
   * 从前那一行（`sidecarHello`）把控制面的长期令牌打到 stdout，前提是"壳 spawn 了它"。
   * 壳不再 spawn 之后 stdout 的去处由平台决定——launchd / systemd 把它重定向进一份
   * 没人管权限、也没人轮转的日志文件。凭证因此改走盘上那份 0600 的一次性引导凭据。
   *
   * 而**剩下这行不带凭证的通知也不留在 stdout 上**：壳那边已经把子进程的 stdout 接到了
   * `Stdio::null()`（发现机制统一走 `daemon.json`，一条路比两条路可信），也就是说
   * 打在 stdout 上的东西今天一个读者都没有。走 stderr 它就落进本进程自己那份轮转日志，
   * 排障时"它到底起到哪一步了"有据可查。
   *
   * **为什么是最后一行**：这一句的意思是"可以来连了"。它从前排在 `arm()` 后面一行，
   * 那时心跳、探针、结局盯梢与调度循环**一件都还没装**——壳读到这句话就去连，而它连上
   * 之后问「后台服务在不在」，得到的是一个还没起来的服务。排到最后之后这句话说的就是
   * 它字面上那件事。约束仍然只有一条且仍然满足：**排在 `arm()` 之后**，那之前盘上那份
   * 记录里没有可兑的凭据，第一次连接必然失败，且失败的样子与"被抢先兑走"一模一样。
   *
   * （壳还有第二条发现路径——`arm()` 写下的 `daemon.json`。那条路够得着的窗口由上面
   * 那个"探针排在开端口之前"堵住，两处一起才是完整的。）
   */
  stderr.write(daemonReadyLine(listening));
  return {
    host,
    plugins,
    listening,
    heartbeat,
    stop: async () => {
      /*
       * **循环先停，排在关监听之前。** 它是唯一一个会在收场过程中**主动发起新运行**
       * 的东西；留着它转，一次刚好落在这段窗口里的触发会在会话锁已经交还之后重新取
       * 一把，而进程随即退出——那把锁就留在盘上，冒充"上次崩了"。这与
       * `shutdownHost` 里"先关监听再还锁"是同一条理由，只不过换了个发起方。
       *
       * **停表不够，还要等在飞的落地。** `stop()` 只置停表位，对已经在跑的那一轮和
       * 已经交出去的 dispatch 没有任何约束（后者刻意不被 await）。实测过：一次干净的
       * `stop()` 之后盘上躺着一把 pid 已死的会话锁，正常关机与崩溃在盘上长得一模一样
       * ——恰好毁掉 `shutdownHost` 那段注释里说的唯一线索。`quiesce()` 自带超时，
       * 等不完也照常往下走：`SIGTERM` 之后不退出的进程比一把残留的锁坏得多。
       */
      loop.stop();
      await loop.quiesce();
      await stopConnectors();
      await plugins.revoke();
      /*
       * **封账排在关监听之前。**
       *
       * `listening.close()` 里 `socket.destroy()` 是同步发起的，`'close'` 却是异步
       * emit 的——于是 `clientClosed()` 会在关监听**之后**才被调到，`mint()` 往盘上写
       * 一份崭新的、可兑的引导凭据，与 `removeDaemonEndpoint()` 抢同一个文件名。
       * 实测：壳连着时收场之后 `readDaemonEndpoint()` 读回 `live`——一份指向已关端口的
       * 可兑凭据。封账之后那些迟到的 `'close'` 落到一本封了的账上，什么都不做。
       */
      await book.seal();
      // 盯梢跟着循环一起停：它订阅着宿主的信封，留着就是一条指向已拆宿主的引用。
      outcomes.stop();
      await shutdownHost({
        host,
        listening,
        heartbeat,
        endpoint: () => removeDaemonEndpoint(target.home),
      });
      revokeProbe();
      restoreRoot();
      /*
       * **锁最后还，一步都不许提前。**
       *
       * 还得早了，下一个实例会在本进程还没收完的那段窗口里起来：那时会话锁还没交还、
       * 端点记录还没删、心跳文件还在，而它会照着"上一次崩了"去接管——把一次正常重启
       * 伪装成一次崩溃恢复，恰好毁掉 `shutdownHost` 那段注释里说的唯一线索。
       *
       * `SIGKILL` 走不到这一行，**而那正好不需要处理**：进程一没内核就把端口收回去，
       * 盘上没有任何东西留给下一个人去判定。这是选端口而不是锁文件买到的全部东西。
       */
      await lock.release();
      parts.stopLogging();
    },
  };
}

/**
 * 进程入口：装好后台服务，再把**只有真进程才有**的那几样接上——关停行、两个信号、
 * `process.exit`。
 *
 * **这里刻意不做任何判断**。所有判断都在 `startDaemon` 里，因为这一层测不了：
 * 它装信号处理器、劫持 stdin、并且以调 `process.exit` 收尾。
 */
export async function startFromArgv(argv: readonly string[]): Promise<void> {
  // 在启动 Promise 完成之前安装所有退出入口，避免发现记录先于信号处理器就绪。
  const starting = startDaemon({ argv, env: process.env });
  const stop = stopAfterStartup(starting, {
    report: (message) => {
      process.stderr.write(message);
    },
    exit: () => {
      process.exit(0);
    },
  });
  /*
   * **一行 `shutdown` 那条通道，对端终于接回来了。**
   *
   * 它是壳唯一能用的关停方式（`Child::kill()` 在两个平台上都不可捕获，于是信号处理器
   * 在打包应用里是死代码）。有整整一轮壳把这根管子接到了 `Stdio::null()` 上，于是这里
   * 守着的是一条**没有对端**的通道——加上壳退出时不带走后台服务，合起来的后果是没有
   * 任何普通用户够得着的动作能停掉它。壳侧那三处已经改回来（`lib.rs` 的
   * `launch_daemon` / `adopt` / `shutdown`）。
   */
  watchShutdownLine(process.stdin, () => {
    stop('收到关停请求');
  });
  /*
   * **第二重保险：那根管子的写端关掉。**
   *
   * 壳被 `SIGKILL`（活动监视器里强制退出、系统 OOM、崩溃）时，它连那一行都发不出来，
   * 而写端随进程消失是内核保证的。**只在 stdin 是管道时才认**——理由与判法写在
   * `exitWhenParentPipeCloses` 上：`topos daemon start` 那一路读到的是立即 EOF，
   * 不加这个条件它会在起来的那一刻当场自杀。
   */
  exitWhenParentPipeCloses(() => {
    stop('起本进程的那一个已经不在了');
  });
  /*
   * **两个信号都接**。此前只接 `SIGTERM`，而开发期最常见的收场方式是 Ctrl-C，
   * 走的是 `SIGINT`——于是每一次 `app dev` 重启都留下一把没还的锁。
   */
  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.on(signal, () => {
      stop(`收到 ${signal}`);
    });
  }
  await starting;
}

/**
 * 抢这个数据根的单实例锁；**抢不到就当场失败**。
 *
 * ## 抢不到不许静默退出
 *
 * 两处都要：写一行到 stderr（它已经被 `captureStderr` 接进排障日志，是事后唯一
 * 说得出"它为什么没起来"的地方），**并且**抛。只写日志的话调用方会拿到一个
 * "起来了"的返回值，而根本没有服务；只抛的话，由平台自启拉起的那一路上
 * 一行痕都不留——那正是最需要它的一路。
 *
 * 抛的是 `HostError` 而不是裸 `Error`：`topos daemon start` 与桌面壳都要分得清
 * "已经有一个在跑"（一次可预期的拒绝）与"起崩了"（一次故障），而它们分不了堆栈。
 */
async function holdSingleInstance(
  home: string,
  stderr: StderrLike,
  cleanUp: () => void,
): Promise<SingleInstanceHeld> {
  const outcome = await acquireSingleInstance({ home });
  if (outcome.ok) {
    return outcome;
  }
  const message = singleInstanceBusyMessage(outcome);
  stderr.write(`[topos-host] ${message}\n`);
  // 日志得在抛之前收干净：这条路上没有别人会替它关。
  cleanUp();
  throw new HostError('DAEMON_ALREADY_RUNNING', message, { httpStatus: 409, rpcCode: -32003 });
}

function nonBlank(value: string | undefined): string | undefined {
  return value === undefined || value.trim() === '' ? undefined : value.trim();
}

function flag(argv: readonly string[], name: string): string | undefined {
  const index = argv.indexOf(name);
  if (index === -1) {
    return undefined;
  }
  return nonBlank(argv[index + 1]);
}

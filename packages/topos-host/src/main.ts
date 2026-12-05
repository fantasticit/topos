import { stopAfterStartup } from './process-shutdown.js';
import os from 'node:os';
import { resolve } from 'node:path';

import { readBootstrap, settleCleanup, type BootstrapDeps } from '@topos/core';
import { createNodeProcessRunner } from '@topos/core/deploy';
import { type PluginRuntimeCatalogEntry, type PluginRuntimeHost } from '@topos/plugin-runtime';
import { readDesktopConfig } from './desktop-config.js';
import { startShellPathHydration } from './user-shell-path.js';
import { setHostEnvironmentSettled } from './host-environment-settled.js';
import { installPluginCatalog } from './plugin-catalog-rpc.js';
import {
  installHostProcessPolicy,
  type HostProcessPolicyOptions,
} from './host-process-policy-wire.js';
import { createLocalProcessPolicy } from './local-process-deployment.js';

import { refreshPluginBackgroundServices } from './plugin-enablement-rpc.js';
import { sweepOrphanedSummons } from './summon-release.js';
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
  captureStderr,
  createRotatingLog,
  daemonLogPath,
  startHeartbeat,
  supervisionFromArgv,
  type HeartbeatController,
  type RotatingLog,
  type StderrLike,
} from './health/index.js';
import { enableModelKnowledgeUpdates } from './model-knowledge.js';
import { ToposHost } from './host.js';
import type { HostOptions } from './host-options.js';
import { daemonReadyLine, startListening, type ListeningHost } from './listen.js';
import { exitWhenParentPipeCloses, outliveParent } from './parent-watchdog.js';
import { sweepStaleTemporaries } from './stale-temp.js';
import { startDaemonPlugins } from './daemon-plugins.js';
import { createPluginSettling } from './plugin-activation-gate.js';
import { createPhaseLog, type PhaseMark } from './startup-timeline.js';
import { scheduleCompileCacheFlush } from './compile-cache.js';
import { mintToken } from './token.js';
import { DEFAULT_USER_ID } from './types.js';
import { createLocalHistoryMaintenance } from '@topos/core/deploy';
import { runPendingStorageMaintenance } from './storage/history-startup.js';
import { closeStorageAndBackgroundServices } from './storage/service.js';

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
 * 收场：**停止收连接 → 排空插件数据作用域 → 还锁 → 拆运行时**，顺序不能换。
 *
 * 先关监听再还锁：反过来的话，一个刚进来的 `session.submit` 会在还锁之后
 * 重新取一把，而进程随即退出——那把锁就留在了盘上，冒充"上次崩了"。
 * 插件作用域排在还锁之前：其中的 quiesce/close 仍可能结算需要会话资源的在途任务；
 * 先还锁会让下一实例与旧插件收尾同时操作同一份账。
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

export function shutdownHost(parts: {
  readonly host: {
    closePluginDataScopes(): Promise<void>;
    releaseSessionLocks(): Promise<void>;
    dispose(): void | Promise<void>;
  };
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
  const running = settleCleanup(
    [
      () => parts.listening.close(),
      () => parts.host.closePluginDataScopes(),
      () => parts.host.releaseSessionLocks(),
      /*
       * **心跳停在还锁之后。**
       *
       * 停表会往心跳文件里写一份 `lifecycle: 'closed'` 的终局记录（**不删文件**，理由写在
       * 下次启动仍要用这份终局时刻判断停机窗口），而那份记录的意思就是"它没在跑"。排在
       * 还锁之前的话，那段窗口里读方看到的是一个已经收了场的服务、**却仍然握着一把 pid
       * 活着的会话锁**——那正是 `parent-watchdog.ts` 里那个最难查的孤儿形态换了个主语，
       * 且这一次是我们自己造的。
       */
      () => parts.heartbeat?.stop(),
      () => parts.host.dispose(),
      /*
       * 端点记录排在最后：删文件是可能抛的动作（权限、IO），而任何可能抛的东西都不许
       * 排在还锁前面——还不掉的锁会冒充"上次崩了"。删不掉也不至于把客户端引到一个死端口，
       * 那份记录自己带着"写它的进程还在不在"这条陈旧判定。
       */
      () => parts.endpoint?.(),
    ],
    { message: 'Host 收场未能完整释放。' },
  );
  shuttingDown.set(parts.host, running);
  return running;
}

interface DaemonStopTasks {
  closeBackgroundServices(): void | Promise<void>;
  revokePlugins(): void | Promise<void>;
  sealBook(): void | Promise<void>;
  shutdownHost(): void | Promise<void>;
  restoreRoot(): void | Promise<void>;
  releaseLock(): void | Promise<void>;
  stopLogging(): void | Promise<void>;
}

const DAEMON_STOP_ORDER: readonly (keyof DaemonStopTasks)[] = [
  'closeBackgroundServices',
  'revokePlugins',
  'sealBook',
  'shutdownHost',
  'restoreRoot',
  'releaseLock',
  'stopLogging',
];

/**
 * 真实 daemon 外层收场门闩；分离出来让七阶段的顺序与 once 语义可直接验证。
 *
 * `onStage` 在**每一阶段开始之前**被告知（阶段日志用它）：记在开始之前而不是结束之后，
 * 最后一段「关日志」才也有一行，相邻两行相减就是上一段的耗时。
 */
export function createDaemonStop(
  tasks: DaemonStopTasks,
  onStage: (stage: keyof DaemonStopTasks) => void = () => undefined,
): () => Promise<void> {
  let stopping: Promise<void> | undefined;
  return () => {
    stopping ??= settleCleanup(
      DAEMON_STOP_ORDER.map((stage) => () => {
        onStage(stage);
        return tasks[stage]();
      }),
      { message: '后台服务收场未能完整释放。' },
    );
    return stopping;
  };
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
 * 桌面宿主的**组合根那一行**：catalog 贡献、Office 预览与后台服务延后启动在这里接上。
 *
 * 抽成转出的函数是为了让"这条线真的接上了"测得出来——`startFromArgv` 会真的去开端口。
 */
export type DesktopHostOptions = Pick<HostOptions, 'officePreview' | 'pluginContributions'> & {
  readonly pluginCatalog?: readonly PluginRuntimeCatalogEntry[];
  readonly pluginActivationControl?: Pick<PluginRuntimeHost, 'setEnabledPluginIds'>;
  readonly processPolicy?: HostProcessPolicyOptions | undefined;
  /** 后台插件激活时，等所有提供方注册后再启动后台服务。 */
  readonly deferPluginBackgroundServiceStart?: boolean;
  /** 用户 shell 的 `PATH` 回填收场的时刻，见 `host-environment-settled.ts`。 */
  readonly environmentSettled?: Promise<void> | undefined;
};

export function createDesktopHost(
  target: StartupTarget,
  options: DesktopHostOptions = {},
): ToposHost {
  const host = new ToposHost({
    home: target.home,
    userId: target.userId,
    ...(options.officePreview === undefined ? {} : { officePreview: options.officePreview }),
    ...(options.pluginContributions === undefined
      ? {}
      : { pluginContributions: options.pluginContributions }),
    deferPluginBackgroundServices: true,
  });
  enableModelKnowledgeUpdates(host, (url, init) => fetch(url, init));
  if (options.environmentSettled !== undefined) {
    setHostEnvironmentSettled(host, options.environmentSettled);
  }
  if (options.pluginCatalog !== undefined) {
    installPluginCatalog(host, options.pluginCatalog, options.pluginActivationControl);
  }
  if (options.processPolicy !== undefined) {
    installHostProcessPolicy(host, options.processPolicy);
  }
  if (options.deferPluginBackgroundServiceStart !== true) {
    host.startPluginBackgroundServices();
  }
  return host;
}

/**
 * 排障日志的落点。**在数据根之下**——用户备份数据根时它跟着走，而系统临时目录
 * 会在重启时被清掉，恰好清掉的是"上一次它是怎么没的"。
 */
export { daemonLogPath } from './health/index.js';

/**
 * 调度主循环多久推进一次。
 *
 * **这个数的主人是 §5**（「每个 tick 按墙钟重新判」那条主循环），本块只是把它写进心跳
 * 记录里供读方判陈旧——`@topos/core` 的 `health/record.ts` 明写"两个间隔也写进记录"，
 * 为的是升级期间新壳读旧 daemon 的心跳时不必自己存一份常量。§5 落地时把值挪过去，
 * 这里跟着引。
 */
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
  /** 独立的 bundled plugin-catalog 根；不给即只发现本地插件目录。 */
  readonly pluginCatalogRoot?: string | undefined;
  /**
   * 「随本服务一起安装」的那份目录在哪；缺省按本包位置推出（`plugin-catalog-trust.ts`）。
   * 只有它走结构核对，其余目录全量。注入只为用例。
   */
  readonly shippedPluginCatalogRoot?: string | undefined;
  /** 已由嵌入方验证的目录快照；测试与嵌入宿主可替代文件系统发现结果。 */
  readonly pluginCatalog?: readonly PluginRuntimeCatalogEntry[] | undefined;
  /**
   * 先开放控制面，插件在后台激活（`plugin-activation-gate.ts`）。只有真实进程入口打开它：
   * 进程内嵌入方（`topos daemon start`、用例）拿到句柄时要的是装配完的宿主。
   */
  readonly deferPluginActivation?: boolean | undefined;
  /** 测试或嵌入宿主可覆盖；生产缺省使用 desktop local-host 只读 ceiling。 */
  readonly processPolicy?: HostProcessPolicyOptions | undefined;
  /** 进程入口回填用户 shell `PATH` 的收场时刻；不给即视为环境表从一开始就是全的。 */
  readonly environmentSettled?: Promise<void> | undefined;
}

export interface DaemonHandle {
  readonly host: ToposHost;
  readonly plugins: PluginRuntimeHost;
  readonly listening: ListeningHost;
  readonly heartbeat: HeartbeatController;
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
  // 阶段日志（`startup-timeline.ts`）：第一行的单调时间就是 Node 冷启动 + 载入宿主那一段。
  const mark = createPhaseLog((line) => stderr.write(line));
  mark('startup.begin');
  /*
   * **收场阶梯。** 装配每往前一步就把它的撤销压进来，出岔子时倒着全跑一遍。
   *
   * 从前这里只有一个 `try` 包着 `startListening` 那一行，而它**之后**还有凭据封账、
   * 心跳与探针等步骤没有清理路径。`startDaemon` 是转出去的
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
   * 壳照着它连过去必然失败，而先起的那个仍握着会话锁、仍在执行后台工作、仍在消耗配额，
   * 却没有任何一处看得见它。**互斥必须发生在第一次落盘之前，不是落盘的时候。**
   *
   * 排在日志之后，是因为抢不到这件事本身要有落点：那一行是事后唯一说得出
   * "它为什么没起来"的东西。
   */
  const lock = await holdSingleInstance(target.home, stderr, () => unwind.run());
  mark('startup.lock');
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
    await createLocalHistoryMaintenance(target.home).recover();
    const plugins = await startDaemonPlugins({ options, target, catalogRoot, mark, stderr, log });
    mark('startup.plugins', { plugins: plugins.catalog.length });
    const hostRef: { current?: ToposHost } = {};
    unwind.push(async () => {
      await closeStorageAndBackgroundServices(hostRef.current);
      await plugins.revoke();
      await hostRef.current?.dispose();
    });
    const host = createDesktopHost(target, {
      deferPluginBackgroundServiceStart: true,
      ...(options.environmentSettled === undefined
        ? {}
        : { environmentSettled: options.environmentSettled }),
      ...(options.officePreview === undefined ? {} : { officePreview: options.officePreview }),
      pluginContributions: plugins.registry,
      pluginCatalog: options.pluginCatalog ?? plugins.catalog,
      pluginActivationControl: plugins,
      processPolicy:
        options.processPolicy ?? createLocalProcessPolicy(options.pluginCatalog ?? plugins.catalog),
    });
    hostRef.current = host;
    await runPendingStorageMaintenance(host);
    const settling = createPluginSettling(host, {
      deferred: options.deferPluginActivation === true,
      activate: async () => {
        await refreshPluginBackgroundServices(host, {});
        // 启用集合兑现之后：提供方加载失败的那些召唤在后台取消（不拖住开放监听）。
        sweepOrphanedSummons(host);
      },
      mark,
      stderr,
    });
    await settling.beforeListening();
    mark('startup.host');
    const daemon = await wireDaemon({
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
      mark,
    });
    settling.afterListening();
    return daemon;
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
  /** 阶段日志（`startup-timeline.ts`）。 */
  readonly mark: PhaseMark;
}

function startDaemonHeartbeat(
  parts: Pick<WiringParts, 'options' | 'target' | 'argv' | 'stderr'>,
  now: () => number,
): HeartbeatController {
  const { options, target, argv, stderr } = parts;
  return startHeartbeat({
    path: daemonHeartbeatPath(target.home),
    pid: process.pid,
    supervision: supervisionFromArgv(argv) === 'platform' ? 'platform' : 'on-demand',
    now,
    ...(options.beatIntervalMs === undefined ? {} : { beatIntervalMs: options.beatIntervalMs }),
    onError: (error: unknown) => {
      stderr.write(`[topos-host] 心跳落盘失败：${String(error)}\n`);
    },
  });
}

/**
 * 监听 → 引导凭据 → 心跳 → 就绪通知。
 *
 * **每一步都把自己的撤销压进阶梯**：这一段里任何一处抛出去，调用方会倒着拆干净。
 * 「每一步」是字面意思——差一步都不成立；每份资源的撤销都紧邻它的创建处压栈。
 *
 * 就绪通知排在最后一行：否则"可以来连了"这句话会在通用进程健康尚未装好时发出去。
 */
async function wireDaemon(parts: WiringParts): Promise<DaemonHandle> {
  const { options, target, host, plugins, lock, restoreRoot, stderr, unwind, mark } = parts;
  const now = options.now ?? Date.now;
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
  mark('startup.listening');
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
     * 让后台服务当场死掉——而"客户端关闭后后台贡献继续运行"正是这一整块存在的理由。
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
  mark('startup.armed');
  /*
   * 心跳起在**取到单实例锁之后**（清单上写的就是这个）。
   *
   * 这一条从前是句空话：那时没有任何互斥，离它最近的一件事只是"服务端口绑成功"，
   * 而那个端口是 0——内核每次给一个新的，绑成功不构成任何排他性。现在锁在
   * `holdSingleInstance` 那一行真的拿到了，这句话才成立：心跳记录说"它在运行"，
   * 而"它"只可能有一个。
   */
  const heartbeat = startDaemonHeartbeat(parts, now);
  unwind.push(() => {
    heartbeat.stop();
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
   * 那时心跳与探针还没装齐——壳读到这句话就去连，而它连上
   * 之后问「后台服务在不在」，得到的是一个还没起来的服务。排到最后之后这句话说的就是
   * 它字面上那件事。约束仍然只有一条且仍然满足：**排在 `arm()` 之后**，那之前盘上那份
   * 记录里没有可兑的凭据，第一次连接必然失败，且失败的样子与"被抢先兑走"一模一样。
   *
   * （壳还有第二条发现路径——`arm()` 写下的 `daemon.json`。那条路够得着的窗口由上面
   * 那个"探针排在开端口之前"堵住，两处一起才是完整的。）
   */
  stderr.write(daemonReadyLine(listening));
  mark('startup.ready');
  const stop = createDaemonStop(
    {
      closeBackgroundServices: () => closeStorageAndBackgroundServices(host),
      revokePlugins: () => plugins.revoke(),
      sealBook: () => book.seal(),
      shutdownHost: () =>
        shutdownHost({
          host,
          listening,
          heartbeat,
          endpoint: () => removeDaemonEndpoint(target.home),
        }),
      restoreRoot,
      releaseLock: () => lock.release(),
      stopLogging: parts.stopLogging,
    },
    (stage) => {
      mark(`stop.${stage}`);
    },
  );
  return {
    host,
    plugins,
    listening,
    heartbeat,
    stop: () => {
      /*
       * **所有插件后台贡献先停，排在关监听之前。** 其中可能有会主动发起新运行的贡献；
       * 通用生命周期会等待各贡献自己的 `close()`，插件负责在其中停表并等待在飞工作收场。
       * Host 不知道哪一个插件有循环，也不需要知道。
       */
      /*
       * 封账排在 shutdownHost 前；daemon 锁与日志仍是最后两步。具体七阶段由
       * `createDaemonStop` 固定，不能在这里再复制一条容易漂移的 await 链。
       */
      return stop();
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
  // 回填要等宿主就绪才起，宿主却要在那之前拿到「回填收场」这一刻：先交一个占位，回填收场时兑现。
  let environmentReady!: () => void;
  const environmentSettled = new Promise<void>((resolve) => {
    environmentReady = resolve;
  });
  const starting = startDaemon({
    argv,
    env: process.env,
    deferPluginActivation: true,
    environmentSettled,
  });
  /*
   * **就绪之后回填用户 shell 的 `PATH`**，理由与三条决定见 `user-shell-path.ts`。
   *
   * 写回的是 `process.env` 本身：`host.env` 就是它，之后每一轮的环境表都从这里算。
   * 挂在 `exit` 上是因为子进程在独立进程组里，这里不收走，卡在启动文件里的 shell 会留下来。
   */
  const hydration = startShellPathHydration({
    ready: starting,
    platform: process.platform,
    env: process.env,
    homeDir: os.homedir(),
    runner: createNodeProcessRunner(),
    report: (line) => {
      process.stderr.write(line);
    },
  });
  void hydration.settled.then(environmentReady);
  process.once('exit', hydration.cancel);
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
  /*
   * **就绪之后把编译缓存落盘**（Q2）。从前缓存只在进程正常退出时写：每次退出都要付一次写盘，
   * 被壳 8 s 硬杀、被任务管理器结束的那一次一个字节都不写，缓存就永远建不起来。
   */
  scheduleCompileCacheFlush(createPhaseLog((line) => process.stderr.write(line)));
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

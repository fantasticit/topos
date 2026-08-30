/**
 * 命令分派。
 *
 * 一条命令一条分支，**退出码一律由被调用方返回**——这里不自己编码任何映射。
 * 多一处映射就多一份会漂移的表，而这张表上最要紧的那一条（码 3 不等于码 0）
 * 恰恰是漂移了也不会有人立刻发现的。
 */
import { EXIT_CODES } from '../exit-codes.js';
import { CLI_VERSION } from '../version.js';
import type { PluginCliServices } from '@topos/core/extension';

import type { ParsedCommand } from './args.js';
import { createInProcessConnector } from './connect.js';
import { daemonCommand } from './daemon.js';
import { daemonRecordPathsOf, readDaemonHealth } from './daemon-records.js';
import { doctorCommand } from './doctor.js';
import { initCommand, type InitDeps } from './init.js';
import { replayCommand } from './replay.js';
import { reportCommand } from './report.js';
import { runCommand, type RunConnector } from './run.js';
import { openProcess, openWorkspace } from './runtime.js';
import { resolveHome, resolveSettings } from './settings.js';
import { inkWizardRunner } from './setup-ui.js';
import type { WizardRunner } from './setup.js';
import { wsCommand } from './ws.js';
import type { DaemonDeps } from './daemon.js';
import type { ReplHostDeps } from '../repl/types.js';
import type { CliIo } from '../cli.js';
import type { EnvTable } from './config.js';
import type { EndpointProbe } from './doctor.js';
import type { MountTui } from './tui.js';
import {
  pluginCliUsage,
  type PluginCliCommands,
  type PluginCliCapabilities,
} from './plugin-cli.js';

export const USAGE = `topos ${CLI_VERSION}

用法：
  topos                         **进入持续会话**：一句一轮，后一轮看得见前一轮；
                                常驻输入框在模型输出时照样能打字，斜杠命令见 /help。
                                没有交互终端时它是参数错误——会话总得有个输入端。
  topos run [任务]              给了任务就跑一次性；不给任务等同于裸 topos
                                交互执行；无终端时自动转非交互
    -p <文件>                   从文件读取任务
    --json                      帧以 JSON 行输出到标准输出（**蕴含非交互**）
    --interactive / --no-interactive
    --max-turns <N>             轮数预算（一步 = 一次模型请求加上它发起的工具调用）。
                                缺省 3000：不挡路，真正的刹车是失败预算与 Ctrl+C
    --session <id>              续用一个会话
  topos replay <sessionId>      从会话日志重建并渲染一次运行
  topos report <runId>          把一次运行的现场打包成一个归档（已脱敏）
    --out <文件>                写到指定路径，缺省 ./topos-report-<runId>.json
    --include-files             连工作区文件正文一起打包（**缺省不含**）
  topos init                    配置向导：用户名、数据根、工作区、模型端点。
                                写进 <数据根>/cli/config.json（权限 0600）与
                                ~/.topos/home.json（只记数据根在哪）。
                                什么都没配时，裸 topos 会先走它。**需要终端。**
  topos doctor                  自检：端点连通性、沙箱后端与强制完整性、插件诊断
  topos daemon start            启动后台服务并**驻留在前台**（桌面应用与平台的开机
                                自启机制走的是同一个程序）。同一台机器上只允许一个：
                                已经有一个在运行时退出，并报出它的进程号。
  topos daemon status           在跑吗、进程号、端口、最近一次心跳。
  topos daemon stop             停这一次，**不动**开机自启注册
  topos daemon uninstall        停掉**且**撤销开机自启注册
  topos ws list|use <id>|new <id>
  topos --version / --help

退出码：
  0 运行正常结束   1 运行以错误终止   2 配置或参数错误
  3 达到最大轮数（伪成功，不同于 0）   4 被中止   5 沙箱不可用

环境变量（**压过配置文件**——一次性的显式指定赢过上一次的持久设置）：
  TOPOS_HOME  TOPOS_USER  TOPOS_WORKSPACE
  TOPOS_MODEL_BASE_URL  TOPOS_MODEL_API_KEY  TOPOS_MODEL
  TOPOS_SANDBOX_MODE（缺省 workspace-write）  TOPOS_SANDBOX_ENFORCEMENT（缺省 partial）
  TOPOS_MODEL_USAGE_SCOPE       输入用量的口径：cache-included（已含缓存命中）/
                                cache-excluded（已扣除缓存命中，需另加缓存读）。
                                **不配就不给合计**——两种口径差一个数量级。
  TOPOS_MODEL_FILL_USAGE        声明该端点确实不回传的用量字段（逗号分隔），
                                简写 cache = 缓存读写两项。**缺省不补零**：
                                不声明就报错，免得"端点不支持缓存"与
                                "这次没命中缓存"混成同一个 0。
  TOPOS_HOST_ENTRY              后台服务程序文件的完整路径。仅在自定义安装位置、
                                本命令找不到它时才需要设置。
  TOPOS_ASCII=1                 符号降级到纯 ASCII

反馈问题时请附上 topos report <runId> 的产物：它是纯文本、白名单脱敏，
发出去之前你自己 grep 得动。
`;

export interface DispatchDeps {
  readonly io: CliIo;
  readonly env: EnvTable;
  readonly isTty?: boolean;
  /** 运行接入点。缺省接同进程运行时；测试注入脚本化的服务端。 */
  readonly connect?: RunConnector;
  readonly mount?: MountTui;
  readonly probeEndpoint?: EndpointProbe;
  readonly now?: () => number;
  /** 持续会话的宿主接线（会话工厂与进程输入输出）。缺省全接真的。 */
  readonly repl?: ReplHostDeps;
  /**
   * 用户主目录。引导文件（`<homedir>/.topos/home.json`）住在它下面。
   *
   * **注入口存在的理由是可测**：数据根由引导文件决定这条路，若只能靠真实的 `~`
   * 验证，那它就只会在某个用户的机器上第一次被走到。生产不传，取 `os.homedir()`。
   */
  readonly homedir?: string;
  /**
   * 收配置向导那六格答案的一方。**缺省接真界面**；测试注入脚本化的。
   *
   * 它在这一层而不是只在 `init` 命令上：首启触发（裸 `topos` 却什么都没配）
   * 走的是 `run` 那条路，两处必须是同一个实现。
   */
  readonly runWizard?: WizardRunner;
  /**
   * 后台服务命令的接线（端口、自启注册器、执行体）。
   *
   * **两个出入口与主目录不在其列**：它们由本层统一给，各命令各取一份的下场是
   * 「`daemon status` 看的是另一棵数据根」——`ws` 曾经就是这样。
   */
  readonly daemon?: Omit<DaemonDeps, 'io' | 'env' | 'homedir'>;
  readonly readStdin?: (() => Promise<string>) | undefined;
  readonly readSecret?: ((label: string) => Promise<string>) | undefined;
  /** 已由插件 registrar 完成名称校验与冲突裁决的官方插件顶层命令。 */
  readonly pluginCliCommands?: PluginCliCommands | undefined;
  readonly pluginCliCapabilities?: PluginCliCapabilities | undefined;
  /** 当前工作目录。插件命令只拿事实，不自己读取进程全局。 */
  readonly cwd?: string | undefined;
}

function usageOf(deps: DispatchDeps): string {
  return `${USAGE}${pluginCliUsage(deps.pluginCliCommands ?? [], deps.pluginCliCapabilities ?? [])}`;
}

/** 插件 CLI 只看通用宿主服务，不知道配置文档、存储实现或 daemon 文件布局。 */
function pluginCliServicesOf(deps: DispatchDeps): PluginCliServices {
  const homeOf = (): string => {
    const runtime = openProcess({
      home: resolveHome(deps.env, { homedir: deps.homedir }),
      ...(deps.homedir === undefined ? {} : { homedir: deps.homedir }),
      env: deps.env,
    });
    try {
      return runtime.home;
    } finally {
      runtime.dispose();
    }
  };
  return {
    async openWorkspace(options) {
      const runtime = openProcess({
        home: resolveHome(deps.env, { homedir: deps.homedir }),
        ...(deps.homedir === undefined ? {} : { homedir: deps.homedir }),
        env: deps.env,
      });
      try {
        const settings = await resolveSettings(runtime, deps.env, {
          ...(deps.homedir === undefined ? {} : { homedir: deps.homedir }),
        });
        const workspace = await openWorkspace(runtime, {
          userId: settings.userId,
          workspaceId: settings.workspaceId,
          createIfMissing: options.createIfMissing,
        });
        return {
          process: runtime,
          workspace,
          userId: settings.userId,
          home: runtime.home,
          dispose: () => {
            workspace.dispose();
            runtime.dispose();
          },
        };
      } catch (error) {
        runtime.dispose();
        throw error;
      }
    },
    ...(deps.readStdin === undefined ? {} : { readStdin: deps.readStdin }),
    ...(deps.readSecret === undefined ? {} : { readSecret: deps.readSecret }),
    ...(deps.isTty === undefined ? {} : { isTty: deps.isTty }),
    async openProcess() {
      const process = openProcess({
        home: resolveHome(deps.env, { homedir: deps.homedir }),
        ...(deps.homedir === undefined ? {} : { homedir: deps.homedir }),
        env: deps.env,
      });
      try {
        const { userId } = await resolveSettings(process, deps.env, {
          ...(deps.homedir === undefined ? {} : { homedir: deps.homedir }),
        });
        return { process, userId, home: process.home, dispose: () => process.dispose() };
      } catch (error) {
        process.dispose();
        throw error;
      }
    },
    now: deps.now ?? Date.now,
    daemonHealth: () =>
      readDaemonHealth(daemonRecordPathsOf(homeOf()), {
        ...(deps.now === undefined ? {} : { nowEpochMs: deps.now() }),
        ...(deps.daemon?.alive === undefined ? {} : { alive: deps.daemon.alive }),
      }),
  };
}

/**
 * 向导那一路的接线。**缺省接真界面**，测试注入脚本化的。
 *
 * `isTty` 缺省按 `false` 办（"不确定就当没人可问"），因此生产路径上必须显式
 * 把它算出来——`cli.ts` 那一层取的是 `process.stdin.isTTY`。
 */
/**
 * 大多数命令要的就这三样：两个出入口 + 用户主目录。
 *
 * 抽出来不只是去重：`...(deps.homedir === undefined ? {} : {…})` 每重复一次就给
 * `dispatchStandalone` 的圈复杂度加一，加到第五处时它撞上了上限。同一个条件写五遍
 * 本来也不该是分派函数的职责。
 */
function wizardDepsOf(deps: DispatchDeps): InitDeps {
  return {
    io: deps.io,
    env: deps.env,
    ascii: deps.env.TOPOS_ASCII === '1',
    runWizard: deps.runWizard ?? inkWizardRunner,
    ...(deps.isTty === undefined ? {} : { isTty: deps.isTty }),
    ...(deps.homedir === undefined ? {} : { homedir: deps.homedir }),
  };
}

/**
 * 不起运行的那些命令。**返回 `undefined` 即"不归我管"**——用它把分派切成两半，
 * 而不是让一个函数长到没人愿意再往里加分支。
 */
function dispatchStandalone(
  command: ParsedCommand,
  deps: DispatchDeps,
): Promise<number> | number | undefined {
  if (command.kind === 'version') {
    deps.io.out(CLI_VERSION);
    return EXIT_CODES.OK;
  }
  if (command.kind === 'help') {
    deps.io.out(usageOf(deps));
    return EXIT_CODES.OK;
  }
  if (command.kind === 'usage-error') {
    // **未发起任何模型调用**，因此是码 2。
    deps.io.err(`${command.message}\n\n${usageOf(deps)}`);
    return EXIT_CODES.USAGE;
  }
  if (command.kind === 'doctor') {
    return doctorCommand({
      io: deps.io,
      env: deps.env,
      ...(deps.probeEndpoint === undefined ? {} : { probeEndpoint: deps.probeEndpoint }),
      ...(deps.homedir === undefined ? {} : { homedir: deps.homedir }),
    });
  }
  if (command.kind === 'init') {
    return initCommand(wizardDepsOf(deps));
  }
  if (command.kind === 'replay') {
    return replayCommand(command.sessionId, {
      io: deps.io,
      env: deps.env,
      ...(deps.homedir === undefined ? {} : { homedir: deps.homedir }),
    });
  }
  if (command.kind === 'report') {
    return reportCommand(
      { runId: command.runId, out: command.out, includeFiles: command.includeFiles },
      {
        io: deps.io,
        env: deps.env,
        ...(deps.now === undefined ? {} : { now: deps.now }),
        ...(deps.homedir === undefined ? {} : { homedir: deps.homedir }),
      },
    );
  }
  if (command.kind === 'ws') {
    return wsCommand(command, {
      io: deps.io,
      env: deps.env,
      // 缺省落点从  算，测试必须能把它指到临时目录。
      ...(deps.homedir === undefined ? {} : { homedir: deps.homedir }),
    });
  }
  return undefined;
}

/**
 * 专家与流程那两组。**单独一个函数**，不是往 `dispatchStandalone` 里再塞两条分支：
 * 那个函数的圈复杂度已经贴着上限（每条 `...(x === undefined ? {} : {…})` 都记一笔），
 * 再加两个 `if` 就会把它顶出去。切一刀比把上限调高诚实。
 */

/**
 * 后台服务那一组。**又切一刀**，理由与 `dispatchAsset` 完全相同：
 * `dispatchStandalone` 的圈复杂度贴着上限，往里再塞一条 `if` 就顶出去了。
 */
function dispatchDaemon(command: ParsedCommand, deps: DispatchDeps): Promise<number> | undefined {
  if (command.kind !== 'daemon') {
    return undefined;
  }
  return daemonCommand(command.action, {
    ...deps.daemon,
    io: deps.io,
    env: deps.env,
    ...(deps.homedir === undefined ? {} : { homedir: deps.homedir }),
  });
}

export async function dispatch(command: ParsedCommand, deps: DispatchDeps): Promise<number> {
  const standalone = dispatchStandalone(command, deps);
  if (standalone !== undefined) {
    return standalone;
  }
  const daemon = dispatchDaemon(command, deps);
  if (daemon !== undefined) {
    return daemon;
  }
  if (command.kind === 'plugin-cli') {
    return await command.contribution.command.run({
      argv: command.argv,
      env: deps.env,
      cwd: deps.cwd ?? process.cwd(),
      ...(deps.homedir === undefined ? {} : { homedir: deps.homedir }),
      io: deps.io,
      services: pluginCliServicesOf(deps),
    });
  }
  if (command.kind === 'run') {
    return runRun(command, deps);
  }
  // `ParsedCommand` 的其余分支都已在上面落定；到这里说明加了新命令却没接线。
  deps.io.err(`未接线的命令：${JSON.stringify(command)}`);
  return EXIT_CODES.USAGE;
}

function runRun(command: ParsedCommand & { kind: 'run' }, deps: DispatchDeps): Promise<number> {
  return runCommand(command, {
    io: deps.io,
    env: deps.env,
    connect:
      deps.connect ??
      createInProcessConnector({
        ...(deps.now === undefined ? {} : { now: deps.now }),
        ...(deps.homedir === undefined ? {} : { homedir: deps.homedir }),
      }),
    ...(deps.homedir === undefined ? {} : { homedir: deps.homedir }),
    ...(deps.isTty === undefined ? {} : { isTty: deps.isTty }),
    ...(deps.mount === undefined ? {} : { mount: deps.mount }),
    ...(deps.now === undefined ? {} : { now: deps.now }),
    ...(deps.repl === undefined ? {} : { repl: deps.repl }),
    // 首启触发用的就是 `init` 那一套接线：两处各写一遍，迟早出现
    // 「`init` 写了引导文件而首启没写」这种只在一条路径上成立的行为。
    wizard: wizardDepsOf(deps),
  });
}

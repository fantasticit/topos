/**
 * 命令分派。
 *
 * 一条命令一条分支，**退出码一律由被调用方返回**——这里不自己编码任何映射。
 * 多一处映射就多一份会漂移的表，而这张表上最要紧的那一条（码 3 不等于码 0）
 * 恰恰是漂移了也不会有人立刻发现的。
 */
import { EXIT_CODES } from '../exit-codes.js';
import { CLI_VERSION } from '../version.js';
import type { PluginContributionRegistry } from '@topos/plugin-runtime';

import { AUTOMATION_CREATE_HINT_LINES, type ParsedCommand } from './args.js';
import { artifactCommand, libraryCommand } from './artifact.js';
import { automationCommand } from './automation.js';
import { expertCommand, workflowCommand } from './asset.js';
import { createInProcessConnector } from './connect.js';
import { daemonCommand } from './daemon.js';
import { doctorCommand } from './doctor.js';
import { initCommand, type InitDeps } from './init.js';
import { replayCommand } from './replay.js';
import { reportCommand } from './report.js';
import { runCommand, type RunConnector } from './run.js';
import { inkWizardRunner } from './setup-ui.js';
import { skillCommand } from './skill.js';
import type { WizardRunner } from './setup.js';
import { wsCommand } from './ws.js';
import type { DaemonDeps } from './daemon.js';
import type { ReplHostDeps } from '../repl/types.js';
import type { CliIo } from '../cli.js';
import type { EnvTable } from './config.js';
import type { EndpointProbe } from './doctor.js';
import type { MountTui } from './tui.js';
import { mcpCommand } from './mcp.js';
import { externalAgentCommand } from './external-agent.js';

/**
 * 帮助文本里说明那一列的起点。**只在下面那一处用**——其余行的缩进是手排的，
 * 这里不打算把整份 `USAGE` 改成生成的。
 */
const USAGE_DETAIL_INDENT = ' '.repeat(32);

/**
 * 新建那条路的说明，**摆进帮助文本的那一列**。
 *
 * 措辞一个字都不在这里写：唯一那一份在 `args.ts`（`AUTOMATION_CREATE_HINT_LINES`），
 * 参数错那一路（`parseAutomation` 对 `automation add`）读的是同一张表。这里从前手抄了
 * 一份措辞不同的，于是同一件事在 `--help` 与真敲了 `add` 之后是两种说法。
 */
const AUTOMATION_CREATE_HINT_BLOCK = AUTOMATION_CREATE_HINT_LINES.map(
  (line) => `${USAGE_DETAIL_INDENT}${line}`,
).join('\n');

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
    --agent <档案> --project <目录>
                                直接使用 Codex 或 Claude Code，无需配置 Topos 主模型。
                                新建后固定执行引擎与目录；--session 可恢复已有外部会话。
    --authorize-external-task   只授权本次明确提供的外部任务；非交互调用必须显式提供。
                                外部程序完全访问，内部工具不逐项审批，工作树不是强制沙箱。
  topos external-agent list|tasks
  topos external-agent upsert <档案> --provider codex|claude|gemini|antigravity
    --name <名称> --command <程序> --model <模型> --enabled true|false
  topos external-agent check|remove <档案>
  topos external-agent inspect|logs|diff|cancel <任务> --session <会话>
  topos external-agent diff <任务> --session <会话> --target-branch <分支>
  topos external-agent merge <任务> --session <会话> --fingerprint <审阅指纹>
    --target-branch <分支>      detached HEAD 时先用 diff 选择目标，再用新指纹确认合入。
  topos replay <sessionId>      从会话日志重建并渲染一次运行
  topos report <runId>          把一次运行的现场打包成一个归档（已脱敏）
    --out <文件>                写到指定路径，缺省 ./topos-report-<runId>.json
    --include-files             连工作区文件正文一起打包（**缺省不含**）
  topos init                    配置向导：用户名、数据根、工作区、模型端点。
                                写进 <数据根>/cli/config.json（权限 0600）与
                                ~/.topos/home.json（只记数据根在哪）。
                                什么都没配时，裸 topos 会先走它。**需要终端。**
  topos doctor                  自检：端点连通性、沙箱后端与强制完整性、技能发现
  topos skill list              列出**模型看得见的那一份**技能清单（三层叠加：
                                包自带 + <home>/skills + <ws>/skills）
  topos skill add <源>          从**本地目录**或 **git 地址**装一份技能
    --as <名>                   改名装（源里只有一个技能时可用）
    --force                     覆盖同名的那一份（缺省拒绝，不静默覆盖）
                                技能正文会原样进模型上下文——装之前自己读一遍。
  topos skill remove <名>
  topos expert list             列出本工作区看得见的专家（**三层叠加后的那一份**：
                                包自带 + <home>/experts + <ws>/experts）
  topos expert show <名>        打印这份专家的配置正文
  topos workflow list           列出 <ws>/workflows 下的流程。**解析不了的也列出来**，
                                并把它坏在哪儿写到标准错误——看不见就没法去改它
  topos workflow show <名>      打印这份流程的模板正文（坏模板照样读得出来）
  topos daemon start            启动后台服务并**驻留在前台**（桌面应用与平台的开机
                                自启机制走的是同一个程序）。同一台机器上只允许一个：
                                已经有一个在运行时退出，并报出它的进程号。
  topos daemon status           在跑吗、进程号、端口、最近一次心跳。
  topos daemon stop             停这一次，**不动**开机自启注册
  topos daemon uninstall        停掉**且**撤销开机自启注册
  topos automation list         列出本用户的定时任务：执行时间、下一次执行、是否已启用，
                                外加后台服务此刻的运行情况——**没有它，"下一次执行
                                09:00"就是一句假话**
  topos automation show <标识>  某一条的全部信息，含它到点要执行的指令与最近几次执行
  topos automation rm <标识>    删除一条（不可恢复；只是想暂停请用 disable）
  topos automation enable|disable <标识>
                                启用 / 停用一条。停用的任务一次都不会执行
                                **没有 automation add**：新建一条要填执行时间、时区、
                                执行权限、工作区与指令，那是一张表单而不是几个参数。
${AUTOMATION_CREATE_HINT_BLOCK}
  topos ws list|use <id>|new <id>
  topos artifact list           列出本工作区的产物（交付物，不是工作区里的所有文件）
    --run <id>                  只看某次运行产出的
    --kind <k>                  按粗分类筛（document / image / archive / data / code / report / other）
    --label <l>                 按标签筛
    --history                   展开版本链的历史环节（缺省只列每条链的最新一环）
  topos artifact show <id>      详情：溯源、大小、摘要、取回命令，以及可得的摘录
  topos artifact get <id>       取回内容到本地
    -o <目录>                   落点，缺省当前目录
  topos library [--search <q>]  资料库浏览。**含已过期清理的墓碑**——「东西去哪了」要答得上来
    --all                       跨**所有**工作空间列举（缺省只看当前那个）
  topos mcp list                列出用户级 MCP 服务器（秘密只显示来源，不显示值）
  topos mcp add|update <id>     新增或更新服务器；新增与连接配置变更后均保持停用
    --command <程序> [--arg <值>] [--cwd <绝对路径>]
    --url <URL> [--allow-insecure-http]
    --env NAME=ENV_NAME         stdio 环境变量引用，可重复
    --header NAME=ENV_NAME      HTTP 请求头的环境变量引用，可重复
    --bearer-env ENV_NAME       Bearer 的环境变量引用
    --secret bearer|env:NAME|header:NAME
                                秘密值不进入 argv：终端内遮罩读取，非交互时逐行读标准输入
  topos mcp remove|enable|disable|trust|untrust|test <id>
  topos mcp import <文件|-> [--replace]
                                导入常见 mcpServers JSON；- 表示标准输入
  topos --version / --help

退出码：
  0 运行正常结束   1 运行以错误终止   2 配置或参数错误
  3 达到最大轮数（伪成功，不同于 0）   4 被中止   5 沙箱不可用

环境变量（**压过配置文件**——一次性的显式指定赢过上一次的持久设置）：
  TOPOS_HOME  TOPOS_USER  TOPOS_WORKSPACE
  TOPOS_MODEL_BASE_URL  TOPOS_MODEL_API_KEY  TOPOS_MODEL
  TOPOS_SANDBOX_MODE（缺省 danger-full-access）  TOPOS_SANDBOX_ENFORCEMENT（缺省 partial）
  TOPOS_MODEL_CONTEXT_WINDOW    模型上下文窗口大小（token）。**不配就不显示百分比**：
                                猜一个窗口算出来的比例比没有比例更容易误导决策。
  TOPOS_MODEL_USAGE_SCOPE       输入用量的口径：cache-included（已含缓存命中）/
                                cache-excluded（已扣除缓存命中，需另加缓存读）。
                                **不配就不给合计**——两种口径差一个数量级。
  TOPOS_MODEL_FILL_USAGE        声明该端点确实不回传的用量字段（逗号分隔），
                                简写 cache = 缓存读写两项。**缺省不补零**：
                                不声明就报错，免得"端点不支持缓存"与
                                "这次没命中缓存"混成同一个 0。
  TOPOS_WORK / TOPOS_SUBAGENT / TOPOS_WORKFLOW / TOPOS_SKILL_INSTALL / TOPOS_MCP
                                可选能力开关，**缺省全开**，设 0 关掉。
                                关掉工作项会连带关掉流程（流程要落成工作项子树）。
  TOPOS_TEAM=<团队名>           点名才带队；工作区里读不出这个团队即报错，
                                不静默退回单人会话。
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
  /** 已激活插件的通用贡献表；只由进程组合根注入。 */
  readonly pluginContributions?: PluginContributionRegistry | undefined;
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
function hostedDepsOf(deps: DispatchDeps): { io: CliIo; env: EnvTable; homedir?: string } {
  return {
    io: deps.io,
    env: deps.env,
    ...(deps.homedir === undefined ? {} : { homedir: deps.homedir }),
  };
}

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
    deps.io.out(USAGE);
    return EXIT_CODES.OK;
  }
  if (command.kind === 'usage-error') {
    // **未发起任何模型调用**，因此是码 2。
    deps.io.err(`${command.message}\n\n${USAGE}`);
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
  if (command.kind === 'skill') {
    return skillCommand(command, {
      io: deps.io,
      env: deps.env,
      ...(deps.homedir === undefined ? {} : { homedir: deps.homedir }),
    });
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
  if (command.kind === 'artifact') {
    return artifactCommand(command, hostedDepsOf(deps));
  }
  if (command.kind === 'library') {
    return libraryCommand(command.search, hostedDepsOf(deps), command.all);
  }
  return undefined;
}

/**
 * 专家与流程那两组。**单独一个函数**，不是往 `dispatchStandalone` 里再塞两条分支：
 * 那个函数的圈复杂度已经贴着上限（每条 `...(x === undefined ? {} : {…})` 都记一笔），
 * 再加两个 `if` 就会把它顶出去。切一刀比把上限调高诚实。
 */
function dispatchAsset(command: ParsedCommand, deps: DispatchDeps): Promise<number> | undefined {
  if (command.kind === 'expert') {
    return expertCommand(command, hostedDepsOf(deps));
  }
  if (command.kind === 'workflow') {
    return workflowCommand(command, hostedDepsOf(deps));
  }
  return undefined;
}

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

/**
 * 定时任务那一组。**又切一刀**，理由与上面两个函数一字不差：`dispatchStandalone`
 * 的圈复杂度贴着上限。
 *
 * **两个出入口与主目录由本层统一给**（与 `daemon` 那一支同一条）：各命令各取一份的
 * 下场是「`topos automation list` 看的是另一棵数据根」，而它会诚实地说"当前没有
 * 定时任务"——一句没有任何一处说得出为什么的假话。
 */
function dispatchAutomation(
  command: ParsedCommand,
  deps: DispatchDeps,
): Promise<number> | undefined {
  if (command.kind !== 'automation') {
    return undefined;
  }
  return automationCommand(command.action === 'list' ? { action: 'list' } : command, {
    io: deps.io,
    env: deps.env,
    ...(deps.homedir === undefined ? {} : { homedir: deps.homedir }),
    ...(deps.now === undefined ? {} : { now: deps.now }),
  });
}

function dispatchMcp(command: ParsedCommand, deps: DispatchDeps): Promise<number> | undefined {
  if (command.kind !== 'mcp') {
    return undefined;
  }
  return mcpCommand(command, {
    io: deps.io,
    env: deps.env,
    ...(deps.homedir === undefined ? {} : { homedir: deps.homedir }),
    ...(deps.isTty === undefined ? {} : { isTty: deps.isTty }),
    ...(deps.readStdin === undefined ? {} : { readStdin: deps.readStdin }),
    ...(deps.readSecret === undefined ? {} : { readSecret: deps.readSecret }),
  });
}

export async function dispatch(command: ParsedCommand, deps: DispatchDeps): Promise<number> {
  if (command.kind === 'external-agent') {
    return externalAgentCommand(command, hostedDepsOf(deps));
  }
  const standalone = dispatchStandalone(command, deps);
  if (standalone !== undefined) {
    return standalone;
  }
  const asset = dispatchAsset(command, deps);
  if (asset !== undefined) {
    return asset;
  }
  const daemon = dispatchDaemon(command, deps);
  if (daemon !== undefined) {
    return daemon;
  }
  const automation = dispatchAutomation(command, deps);
  if (automation !== undefined) {
    return automation;
  }
  const mcp = dispatchMcp(command, deps);
  if (mcp !== undefined) {
    return mcp;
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
        ...(deps.pluginContributions === undefined
          ? {}
          : { pluginContributions: deps.pluginContributions }),
      }),
    ...(deps.homedir === undefined ? {} : { homedir: deps.homedir }),
    ...(deps.isTty === undefined ? {} : { isTty: deps.isTty }),
    ...(deps.mount === undefined ? {} : { mount: deps.mount }),
    ...(deps.now === undefined ? {} : { now: deps.now }),
    ...(deps.repl === undefined ? {} : { repl: deps.repl }),
    ...(deps.pluginContributions === undefined
      ? {}
      : { pluginContributions: deps.pluginContributions }),
    // 首启触发用的就是 `init` 那一套接线：两处各写一遍，迟早出现
    // 「`init` 写了引导文件而首启没写」这种只在一条路径上成立的行为。
    wizard: wizardDepsOf(deps),
  });
}

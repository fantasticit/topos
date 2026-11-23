/**
 * `topos run`（tasks 5.1，design D2 / D4 / D6）。
 *
 * 一条命令，两种形态，而**它们的差别只有一个：有没有人可问。**
 *
 *  - **交互**：界面挂上、按键接上，审批的三种结局都由用户按出来。
 *  - **非交互**：没有应答通道，审批结局一律「不可用」——不是「拒绝」。
 *
 * 这个分岔在代码里必须是两条真的不同的路径（`onPrompt` 给不给），
 * 而不是一个"没人时就当拒绝"的默认值；后者会让四态设计在第一个宿主上就退化成三态。
 *
 * 退出码在最后一步由 `exit.ts` 从**运行结局**算出来，命令层自己不编码任何映射：
 * 一旦这里也有一份，两份必然漂移，而漂移的那一天码 3 就变成了码 0。
 */
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';

import { EXIT_CODES } from '../exit-codes.js';
import { CLI_VERSION } from '../version.js';
import { asciiMode } from '../render/theme.js';
import type { ViewEvent } from '../render/types.js';
import type { ViewEventSource } from '../render/use-transcript.js';
import type { ClientTransport } from '../transport/types.js';

import { runReplLoop } from '../repl/loop.js';
import { createLineReader } from '../repl/stdin.js';
import type { SlashCompositionRequest } from '../repl/commands.js';
import type { ReplHostDeps, ReplSession } from '../repl/types.js';

import type { RunArgs } from './args.js';
import {
  ENV_KEYS,
  FILL_USAGE_FIELDS,
  FILL_USAGE_SHORTHAND,
  USAGE_SCOPES,
  type EnvTable,
  type ToposConfig,
} from './config.js';
import { loadSettings, type ResolvedSettings } from './settings.js';
import { driveRun } from './drive.js';
import { exitCodeOf } from './exit.js';
import { runSetup, type InitDeps } from './init.js';
import { gitBranchOf, shortenPath } from './place.js';
import { createPlainPrinter } from './plain.js';
import { createPromptBridge } from './prompt-bridge.js';
import { openReplSession, type ReplSessionDeps } from './repl-session.js';
import { mountReplUi } from './repl-tui.js';
import { mountInkTui, type MountTui } from './tui.js';
import type { CliIo } from '../cli.js';
import type { PluginContributionRegistry, PluginRuntimeCatalogEntry } from '@topos/plugin-runtime';
import type { CliPluginGeneration } from './plugin-generation.js';
import { heldSessionRefusal } from './session-holder.js';

/** 产品名。横幅上那一行，别处不重复写。 */
export const PRODUCT_NAME = 'Topos';

/** 一根接好的客户端传输，外加"服务端那边跑完了"的承诺。 */
export interface RunConnection {
  readonly client: ClientTransport;
  /** 服务端侧收尾。命令层等它，免得进程先于运行退出。 */
  readonly finished: Promise<unknown>;
}

export interface ConnectSpec {
  readonly runId: string;
  readonly sessionId: string;
  readonly prompt: string;
  readonly maxTurns: number | undefined;
  readonly budgetMs?: number | undefined;
  readonly env: EnvTable;
  /** 没有交互应答通道时为真。 */
  readonly unattended?: boolean | undefined;
  /**
   * 用户主目录（引导文件的落点）。**由命令层给，接入点不自己去猜**。
   *
   * 它必须在这里而不是只在接入点的构造参数上：注入自己接入点的调用方
   * （测试、嵌入本包的部署方）否则会绕过命令层刚刚解析好的那个数据根，
   * 于是同一条命令里出现两个 `AGENT_HOME`——而两边都不会报错。
   */
  readonly homedir?: string | undefined;
}

/** 接上一次运行。**测试注入脚本化的服务端，生产接真的运行时。** */
export type RunConnector = (spec: ConnectSpec) => Promise<RunConnection>;

export interface RunCommandDeps {
  readonly io: CliIo;
  readonly env: EnvTable;
  readonly connect: RunConnector;
  /** 是否连着终端。缺省即非交互——**不确定时按"没人可问"办**。 */
  readonly isTty?: boolean;
  readonly mount?: MountTui;
  readonly now?: () => number;
  readonly readPromptFile?: (path: string) => Promise<string>;
  /** 持续会话的宿主接线。缺省接真的组合根与进程标准输入。 */
  readonly repl?: ReplHostDeps;
  /** 统一插件运行时已经激活并登记的贡献。 */
  readonly pluginContributions?: PluginContributionRegistry | undefined;
  /** 进程入口固定的统一插件 generation。 */
  readonly pluginGeneration?: CliPluginGeneration | undefined;
  /** 进程入口捕获的统一插件目录快照。 */
  readonly pluginCatalog?: readonly PluginRuntimeCatalogEntry[] | undefined;
  /** 用户主目录。引导文件住在它下面；**测试注入的就是它**。 */
  readonly homedir?: string;
  /**
   * 配置向导那一套接线。**给了才有首启触发**。
   *
   * 不给即维持老行为（缺配置就是一句码 2 的报错）——`run` 这条路上要有向导，
   * 是装配点的决定，不是这里替它做的。
   */
  readonly wizard?: InitDeps;
  /**
   * 插件贡献的斜杠命令与这台机器上已装的扩展能力名单。**只喂给持续会话**
   * （`replMode` → `runReplLoop` 的 `pluginCommands`）。
   *
   * ## 为什么一次性任务（非交互那条路）不接这个口
   *
   * `runCommand` 对一次性任务只有一条路：`promptTextOf` 读到的文本原样交给
   * `driveRun`，`resolveInput` / `composeSlashCommands` 从未出现在这条路径上——
   * 命令行上敲 `topos run "/deploy prod"` 今天就是把这句话原样发给模型，不是本次
   * 改动引入的行为。给它接上插件命令意味着新造一条解析路径，而那条路径上没有
   * 回显、没有可编辑输入区：`insert` 动作在这里连语义都没有（填进哪个输入框？），
   * `send` 动作展开完也没有地方能让用户在发出去之前看一眼。**这是本次接线时刻意
   * 选定的答案，不是遗漏**：斜杠命令只在"能有来回"的持续会话里生效。
   *
   * **由装配点给**：本命令层不知道当前 generation 里有哪些插件命令。缺省即
   * "这一场没有插件命令"，
   * 与此前（插件命令一条都装不上）的外部可见行为一致，不是新的降级。
   */
  readonly pluginCommands?: SlashCompositionRequest;
}

/** 回到左上角并清屏。写成常量是因为它是**行为**（`/clear` 的全部内容），不是装饰。 */
const CLEAR_SCREEN = '\u001B[2J\u001B[H';

/**
 * 拆界面之前**让出一次宏任务**。
 *
 * 不是保险起见，是一处实测过的缺陷：最后一批事件（文本收尾、产出、运行摘要）经合并闸
 * 同步提交给 React 之后，React 把这次更新排在一个宏任务上；而 `unmount()` 紧接着
 * 在同一个微任务里执行，ink 于是把**尚未提交的那一帧**连同它的内容一起拆掉。
 * 屏幕上的结果是：这一轮的最后一段回答、产出行、运行摘要**一行都不出现**。
 *
 * 在真 pty 里量过：立刻拆，六次里六次丢；让出一次宏任务，六次里六次都在。
 * 因此这不是一个赌运行时长的 `sleep`，而是让出**一次调度**——
 * React 的这次更新就排在那上面，让完它必然已经提交。
 *
 * 缺陷此前一直在，只是被掩盖着：一次性运行的最后一批里原本只有运行摘要，
 * 而摘要没了看上去像"界面收得干净"。产出行落进同一批之后它才有了后果——
 * 取回命令是用户接下来唯一的动作依据，丢掉它等于这条功能没有交付。
 */
async function settleFinalFrame(): Promise<void> {
  await new Promise<void>((resolve) => {
    setImmediate(resolve);
  });
}

/** 事件总线：驱动往里推，界面从里订阅。界面不认识传输，驱动不认识界面。 */
function createEventBridge(): ViewEventSource & { push: (event: ViewEvent) => void } {
  const listeners = new Set<(event: ViewEvent) => void>();
  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    push(event) {
      for (const listener of listeners) {
        listener(event);
      }
    },
  };
}

export async function promptTextOf(
  args: RunArgs,
  deps: RunCommandDeps,
): Promise<string | undefined> {
  if (args.promptFile === undefined) {
    return args.prompt;
  }
  const read = deps.readPromptFile ?? ((path: string) => readFile(path, 'utf8'));
  return read(args.promptFile);
}

/**
 * 交互与否。
 *
 * `--json` **蕴含非交互**：帧正往管道里流，管道对面没有人能按键。
 * 显式的 `--interactive` 也压不过它——那会让 JSON 流里混进界面的重绘字节。
 */
export function interactiveOf(args: RunArgs, deps: RunCommandDeps): boolean {
  if (args.json) {
    return false;
  }
  return args.interactive ?? deps.isTty ?? false;
}

/** 配置层面的拦截。**在发起任何模型调用之前**落定，因此它一律是码 2。 */
function configError(config: ToposConfig): string | undefined {
  if (config.unknownFillUsage.length > 0) {
    // 认不出来的补零字段说明用户以为自己声明了什么，而并没有——悄悄忽略它，
    // 第一次模型调用会以一条与配置毫不相干的记账错误终止。
    return (
      `${ENV_KEYS.fillUsage} 里有认不出的字段：${config.unknownFillUsage.join('、')}。` +
      `只接受 ${FILL_USAGE_FIELDS.join(' / ')}，或简写 ${FILL_USAGE_SHORTHAND}（缓存两项）。`
    );
  }
  if (config.invalidUsageSettings.length > 0) {
    // 与上面同一条规矩：拼错的口径被当成"没配"，得到的是一份看着正常、
    // 实则少算一个数量级的用量，而用户以为自己已经说清楚了。
    return (
      `${config.invalidUsageSettings.join('、')} 的值不合法。` +
      `${ENV_KEYS.contextWindow} 要一个正整数；` +
      `${ENV_KEYS.usageScope} 只接受 ${USAGE_SCOPES.join(' / ')}。`
    );
  }
  if (config.endpoint === undefined) {
    return (
      `缺少模型端点配置：${config.missing.join('、')}。` +
      '本包不认识任何端点，也不会替你猜一个；配好后再跑，或先跑 topos doctor 看一眼。'
    );
  }
  return undefined;
}

/**
 * `runReplLoop` 那几个"给了才带"的可选项，**单独一个函数**：塞进 `replMode` 内联的话，
 * 每加一个 `...(x === undefined ? {} : {…})` 都会把那个函数的圈复杂度再加一，
 * 而它已经贴着上限——插件命令这一项就是被这道上限逼出来的这次抽取。
 */
function replLoopOptionalDepsOf(
  args: RunArgs,
  deps: RunCommandDeps,
  session: ReplSession,
): Pick<Parameters<typeof runReplLoop>[0], 'maxTurns' | 'now' | 'pluginCommands'> {
  /*
   * **插件命令的接线点，两个来源、会话优先。**
   *
   * `openReplSession` 从本次固定 generation 物化命令贡献后挂在返回的会话上。
   * 所以真身在会话上，而不是靠 `dispatch.ts` 再递一遍。
   *
   * `deps.pluginCommands` 留着不是冗余：宿主自带 `openSession` 时（用例、以及将来
   * 别的嵌入方）会话上可能没有这一格，那时由调用方直接给。**会话优先**——它是
   * 真的装过插件的那一个。
   *
   * 两个都没有即落回"只有内置那几条"，与插件命令从未装配进命令行时的外部可见行为一致。
   */
  const pluginCommands =
    (session as { readonly pluginCommands?: SlashCompositionRequest }).pluginCommands ??
    deps.pluginCommands;
  return {
    ...(args.maxTurns === undefined ? {} : { maxTurns: args.maxTurns }),
    ...(deps.now === undefined ? {} : { now: deps.now }),
    ...(pluginCommands === undefined ? {} : { pluginCommands }),
  };
}

function replPluginDepsOf(
  deps: RunCommandDeps,
): Pick<ReplSessionDeps, 'pluginCatalog' | 'pluginContributions' | 'pluginGeneration'> {
  return {
    ...(deps.pluginContributions === undefined
      ? {}
      : { pluginContributions: deps.pluginContributions }),
    ...(deps.pluginGeneration === undefined ? {} : { pluginGeneration: deps.pluginGeneration }),
    ...(deps.pluginCatalog === undefined ? {} : { pluginCatalog: deps.pluginCatalog }),
  };
}

/**
 * 持续会话形态（design D1 / D2）。
 *
 * 会话开一次、循环里每输入一句开一次运行。**退出码与一次性模式不共用一套**：
 * 那边的码是脚本判负的依据，这边说的是"这场对话正常收场了"。
 */
export async function replMode(
  args: RunArgs,
  deps: RunCommandDeps,
  config: ToposConfig,
): Promise<number> {
  const host: ReplHostDeps = deps.repl ?? {};
  // 一份设置，两处用：状态栏与 `/context`。各算各的，用户没法判断该信哪一个。
  const settings = { scope: config.usageScope, window: config.contextWindow };
  const session = await (host.openSession ?? openReplSession)({
    env: deps.env,
    ...(args.sessionId === undefined ? {} : { sessionId: args.sessionId }),
    ...(deps.now === undefined ? {} : { now: deps.now }),
    ...replPluginDepsOf(deps),
  });
  const ascii = asciiMode(deps.env as NodeJS.ProcessEnv);
  // **界面优先，按行读兜底**：`--interactive` 允许在管道上跑持续会话，
  // 而管道上没有按键可收——那里挂一个常驻输入框，用户会对着一个永不响应的
  // 光标等下去。两条路都保留，且判据只有一条：这个标准输入是不是终端。
  const ui =
    host.mount === undefined && !isInputTty(host, deps)
      ? undefined
      : (host.mount ?? mountReplUi)({
          productName: PRODUCT_NAME,
          version: CLI_VERSION,
          ascii,
          settings,
          ...(session.enqueue === undefined
            ? {}
            : { onBusySubmit: (text: string) => session.enqueue!(text) }),
          // 输入端结束即会话结束：不听这一下，标准输入关掉之后进程退不出去。
          stdin: host.stdin ?? process.stdin,
          facts: () => ({
            sessionId: session.sessionId,
            workspaceId: session.workspaceId,
            modelName: session.modelName,
            branch: gitBranchOf(process.cwd()),
            cwd: shortenPath(process.cwd(), homedir()),
          }),
          ...(deps.now === undefined ? {} : { now: deps.now }),
        });
  const reader =
    ui === undefined
      ? createLineReader({
          input: host.stdin ?? process.stdin,
          output: host.stdout ?? process.stdout,
          prompt: '> ',
        })
      : undefined;
  try {
    return await runReplLoop({
      io: ui?.io ?? deps.io,
      readLine:
        ui?.readLine ?? reader?.readLine ?? ((): Promise<undefined> => Promise.resolve(undefined)),
      session,
      ascii,
      settings,
      ...replLoopOptionalDepsOf(args, deps, session),
      clearScreen: host.clearScreen ?? ((): void => deps.io.out(CLEAR_SCREEN)),
      ...(ui === undefined
        ? {}
        : {
            onEvent: ui.onEvent,
            onPrompt: ui.onPrompt,
            onTurnStart: ui.onTurnStart,
            onTurnEnd: ui.onTurnEnd,
            interrupt: ui.interrupt,
          }),
    });
  } finally {
    reader?.close();
    ui?.unmount();
    await session.dispose();
  }
}

/** 标准输入是不是终端。**不确定时按"不是"办**——按行读在两种情形下都能跑。 */
function isInputTty(host: ReplHostDeps, deps: RunCommandDeps): boolean {
  if (host.stdin !== undefined) {
    return (host.stdin as NodeJS.ReadStream).isTTY === true;
  }
  return deps.isTty ?? process.stdin.isTTY === true;
}

/**
 * 首启：**什么都没配 + 有人可问 → 先把配置问出来**，然后重新读一遍设置。
 *
 * 判据是"端点缺席"，不是"配置文档不存在"：用环境变量配好了的用户不该被拦一道，
 * 而配了一半的用户恰恰最需要这道。没人可问时一步都不走——那时 `runSetup`
 * 自己会拒绝，随后落回一句如实的配置错误，**绝不挂在无人应答的输入框上**。
 */
async function configureIfNeeded(
  args: RunArgs,
  deps: RunCommandDeps,
  config: ResolvedSettings,
): Promise<ResolvedSettings> {
  if (config.endpoint !== undefined || deps.wizard === undefined || !interactiveOf(args, deps)) {
    return config;
  }
  const code = await runSetup(deps.wizard);
  return code === EXIT_CODES.OK ? loadSettings(deps.env, { homedir: deps.homedir }) : config;
}

export async function runCommand(args: RunArgs, deps: RunCommandDeps): Promise<number> {
  if (args.budgetMs !== undefined && interactiveOf(args, deps)) {
    deps.io.err('时间预算适用于单次非交互运行。请加上 --no-interactive 或 --json。');
    return EXIT_CODES.USAGE;
  }
  // 已归属插件的会话不交主模型续用（与桌面宿主同一判据）：先于配置向导与模型连接。
  if (args.sessionId !== undefined) {
    const refusal = await heldSessionRefusal(args.sessionId, deps);
    if (refusal !== undefined) {
      deps.io.err(refusal);
      return EXIT_CODES.USAGE;
    }
  }
  // **落盘设置也算数**：只认环境变量的话，一个刚跑完向导的用户第一条命令仍会
  // 撞上"缺少模型端点配置"，而他确实配过了。
  const first = await loadSettings(deps.env, { homedir: deps.homedir });
  for (const warning of first.warnings) {
    deps.io.err(warning);
  }
  const config = await configureIfNeeded(args, deps, first);
  const failure = configError(config);
  if (failure !== undefined) {
    deps.io.err(failure);
    return EXIT_CODES.USAGE;
  }
  const prompt = await promptTextOf(args, deps);
  if (prompt === undefined || prompt.trim() === '') {
    // **分岔点就在这里，且只有这一处**：给了任务走一次性，没给且有人可对话就
    // 进持续会话。没人可对话时"缺任务"仍然是参数错误——持续会话总得有个输入端，
    // 而管道对面按不了回车。
    if (interactiveOf(args, deps)) {
      return replMode(args, deps, config);
    }
    deps.io.err(
      '持续会话需要一个能打字的输入端，而当前的标准输入不是终端。' +
        '把任务直接写在命令行上（topos run <任务>）、用 -p 指定一个文件，' +
        '或者加 --interactive 强制从标准输入按行读。',
    );
    return EXIT_CODES.USAGE;
  }

  const now = deps.now ?? Date.now;
  const runId = `run-${now()}`;
  const sessionId = args.sessionId ?? `session-${now()}`;
  const interactive = interactiveOf(args, deps);
  const connection = await deps.connect({
    runId,
    sessionId,
    prompt,
    maxTurns: args.maxTurns,
    ...(args.budgetMs === undefined ? {} : { budgetMs: args.budgetMs }),
    env: deps.env,
    unattended: !interactive,
    ...(deps.homedir === undefined ? {} : { homedir: deps.homedir }),
  });
  return driveConnection(args, deps, connection, runId);
}

export async function driveConnection(
  args: RunArgs,
  deps: RunCommandDeps,
  connection: RunConnection,
  runId: string,
): Promise<number> {
  const interactive = interactiveOf(args, deps);
  const ascii = asciiMode(deps.env as NodeJS.ProcessEnv);
  const bridge = createEventBridge();
  const prompts = createPromptBridge();
  // `--json` 下不挂纯文本打印器：两者写的是同一个标准输出，混在一起会让
  // 逐行 JSON 解析当场失败——而那正是 `--json` 唯一的用途。
  const printer = interactive || args.json ? undefined : createPlainPrinter(deps.io.out, ascii);
  const mount = deps.mount ?? mountInkTui;
  const tui = interactive ? mount({ source: bridge, ascii, onAnswer: prompts.answer }) : undefined;

  try {
    const report = await driveRun({
      transport: connection.client,
      runId,
      ...(deps.now === undefined ? {} : { now: deps.now }),
      onEvent: (event) => {
        bridge.push(event);
        printer?.handle(event);
      },
      ...(args.json ? { onFrame: (frame) => deps.io.out(JSON.stringify(frame)) } : {}),
      // **这一行就是应答通道的有无。** 非交互时它压根不存在。
      ...(interactive ? { onPrompt: prompts.ask } : {}),
    });
    await connection.finished;
    return exitCodeOf(report);
  } finally {
    if (tui !== undefined) {
      // 先让最后一帧画出来，再拆。顺序反过来，这一轮的收尾与产出行就全丢了。
      await settleFinalFrame();
      tui.unmount();
    }
    await connection.client.close();
  }
}

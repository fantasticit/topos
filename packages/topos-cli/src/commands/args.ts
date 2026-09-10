import { AUTOMATION_CREATE_HINT } from '@topos/plugin-automation/node/cli-hints';
/**
 * 命令面的参数解析（design D2）。
 *
 * **手写而不是引入 commander / yargs**：依赖白名单只允许渲染库，禁止应用框架
 * （`test/package/dependency-audit.test.ts` 卡死这条）。界线不在体量，在谁做决定——
 * 参数框架会开始决定命令怎么组织、帮助怎么生成、错误怎么报，而这些正是
 * 「退出码 2 表示参数错误且未发起模型调用」这条契约要自己说了算的地方。
 *
 * 解析**不做任何 I/O、也不读环境**：它把 argv 变成一个结构，仅此而已。
 * 于是"这串参数意味着什么"可以被完整地单测，不必起一个进程。
 */

export const TRANSPORTS = ['inproc', 'stdio'] as const;
export type TransportKind = (typeof TRANSPORTS)[number];

import { parseMcpArgs, type McpArgs } from './mcp-args.js';
import { parseExternalArgs, type ExternalArgs } from './external-args.js';

/**
 * 后台服务的四个动作。**闭集住在解析层**，与 `TRANSPORTS` 同一个理由：
 * 命令面认得的取值就是这一份，命令实现再抄一份，两边迟早漂移。
 *
 * `uninstall` 不是可选项（automation design §2.4）：**没有卸载路径的自启是流氓软件的
 * 定义**。它出现在这张表里就是那条裁决的落点。
 */
export const DAEMON_ACTIONS = ['start', 'status', 'stop', 'uninstall'] as const;
export type DaemonAction = (typeof DAEMON_ACTIONS)[number];

/**
 * 定时任务的五个动作。**闭集同样住在解析层**，理由与 `DAEMON_ACTIONS` 一字不差。
 *
 * **没有 `add`，那是一条裁决不是遗漏**（`proposal.md` 的「明确不做」）：建一条任务要
 * 填触发形态、时区、执行权限、工作区与提示词——那是一张表单，塞进命令行参数会变成
 * 十几个 flag，而那正是 `automation_create` 那四件工具存在的理由。命令行上要新建，
 * 就跟模型说一句话。这条裁决在两处兑现：这张表里没有它，以及 `parseAutomation` 对
 * 真敲了 `add` 的人**点名回答该怎么建**。
 */
export const AUTOMATION_ACTIONS = ['list', 'show', 'rm', 'enable', 'disable'] as const;
export type AutomationAction = (typeof AUTOMATION_ACTIONS)[number];
/** 要一个标识的那四个。`list` 是唯一不要的。 */
export type AutomationTargetAction = Exclude<AutomationAction, 'list'>;

export interface RunArgs {
  readonly agent?: string;
  readonly project?: string;
  readonly authorizeExternalTask?: boolean;
  readonly kind: 'run';
  /** 直接给在命令行上的任务。与 `promptFile` 二选一。 */
  readonly prompt: string | undefined;
  readonly promptFile: string | undefined;
  /** 帧以 JSON 行输出到标准输出。**它蕴含非交互**：管道对面没有人可问。 */
  readonly json: boolean;
  /** 显式指定交互与否；缺省时由是否连着终端决定。 */
  readonly interactive: boolean | undefined;
  readonly maxTurns: number | undefined;
  readonly sessionId: string | undefined;
  readonly transport: TransportKind;
}

/**
 * `artifact list` 的筛选条件。
 *
 * `artifactKind` 而不是 `kind`：这个结构外面那一层的判别字段已经叫 `kind` 了，
 * 两个同名字段挨着放，读的人迟早会拿错一个。
 *
 * **一律不做取值校验**：粗分类的取值集合归 `@topos/core` 所有，命令行照抄一份，
 * 两边迟早漂移——漂移的表现是一个完全合法的新分类被参数解析当场拒掉。
 * 认不出的分类交给资料库去筛，结果是"没有匹配"，那是一句诚实的话。
 */
export interface ArtifactFilter {
  readonly runId: string | undefined;
  readonly artifactKind: string | undefined;
  readonly label: string | undefined;
  /** 展开版本链的历史环节。缺省只列每条链的最新一环。 */
  readonly history: boolean;
}

export type ParsedCommand =
  | { readonly kind: 'help' }
  | { readonly kind: 'version' }
  | RunArgs
  | { readonly kind: 'replay'; readonly sessionId: string }
  | {
      readonly kind: 'report';
      readonly runId: string;
      readonly out: string | undefined;
      /** **缺省 false**：默认不含工作区文件正文（design D5）。 */
      readonly includeFiles: boolean;
    }
  | { readonly kind: 'doctor' }
  | { readonly kind: 'init' }
  | { readonly kind: 'skill'; readonly action: 'list' }
  | { readonly kind: 'skill'; readonly action: 'remove'; readonly name: string }
  | {
      readonly kind: 'skill';
      readonly action: 'add';
      readonly source: string;
      readonly as: string | undefined;
      readonly force: boolean;
    }
  | { readonly kind: 'expert' | 'workflow'; readonly action: 'list' }
  | { readonly kind: 'expert' | 'workflow'; readonly action: 'show'; readonly name: string }
  | { readonly kind: 'artifact'; readonly action: 'list'; readonly filter: ArtifactFilter }
  | { readonly kind: 'artifact'; readonly action: 'show'; readonly id: string }
  | {
      readonly kind: 'artifact';
      readonly action: 'get';
      readonly id: string;
      /** 落点目录。缺省当前目录——**它是命令自己的默认值**，不在解析里替换掉。 */
      readonly out: string | undefined;
    }
  | {
      readonly kind: 'library';
      readonly search: string | undefined;
      /** 跨**所有**工作空间。缺省只看当前那个——干活时别的空间是干扰。 */
      readonly all: boolean;
    }
  | { readonly kind: 'daemon'; readonly action: DaemonAction }
  | { readonly kind: 'automation'; readonly action: 'list' }
  | {
      readonly kind: 'automation';
      readonly action: AutomationTargetAction;
      readonly taskId: string;
    }
  | { readonly kind: 'ws'; readonly action: 'list' }
  | { readonly kind: 'ws'; readonly action: 'use' | 'new'; readonly workspaceId: string }
  | McpArgs
  | ExternalArgs
  /** 参数错误：**未发起任何模型调用**，退出码 2。 */
  | { readonly kind: 'usage-error'; readonly message: string };

function usageError(message: string): ParsedCommand {
  return { kind: 'usage-error', message };
}

/**
 * 取 `--flag value` 里的 value。
 *
 * 缺值返回 `undefined` 而不是空串：`--session` 后面跟着下一个开关时，
 * "当成空串"会静默地开出一个 id 为空的会话，而报错只需要多写一行。
 */
function valueAt(argv: readonly string[], index: number): string | undefined {
  const value = argv[index];
  return value === undefined || value.startsWith('-') ? undefined : value;
}

interface RunAccumulator {
  agent?: string;
  project?: string;
  authorizeExternalTask?: boolean;
  prompt: string | undefined;
  promptFile: string | undefined;
  json: boolean;
  interactive: boolean | undefined;
  maxTurns: number | undefined;
  sessionId: string | undefined;
  transport: TransportKind;
  error: string | undefined;
}

function parseRunFlag(acc: RunAccumulator, argv: readonly string[], index: number): number {
  const token = argv[index] ?? '';
  const take = (): string | undefined => valueAt(argv, index + 1);
  const externalNext = parseExternalRunFlag(acc, token, take, index);
  if (externalNext !== undefined) {
    return externalNext;
  }
  if (token === '--json') {
    acc.json = true;
    return index + 1;
  }
  if (token === '--interactive' || token === '--no-interactive') {
    acc.interactive = token === '--interactive';
    return index + 1;
  }
  if (token === '-p' || token === '--prompt-file') {
    acc.promptFile = take();
    acc.error = acc.promptFile === undefined ? `${token} 需要一个文件路径` : acc.error;
    return index + 2;
  }
  if (token === '--max-turns') {
    const raw = take();
    const parsed = raw === undefined ? Number.NaN : Number.parseInt(raw, 10);
    if (!Number.isInteger(parsed) || parsed <= 0) {
      acc.error = `--max-turns 需要一个正整数，收到：${raw ?? '（空）'}`;
    } else {
      acc.maxTurns = parsed;
    }
    return index + 2;
  }
  if (token === '--session') {
    acc.sessionId = take();
    acc.error = acc.sessionId === undefined ? '--session 需要一个会话标识' : acc.error;
    return index + 2;
  }
  if (token === '--transport') {
    const raw = take();
    if (raw === undefined || !(TRANSPORTS as readonly string[]).includes(raw)) {
      acc.error = `--transport 只接受 ${TRANSPORTS.join(' / ')}，收到：${raw ?? '（空）'}`;
    } else {
      acc.transport = raw as TransportKind;
    }
    return index + 2;
  }
  acc.error = `未知参数：${token}`;
  return index + 1;
}

function parseRun(argv: readonly string[]): ParsedCommand {
  const acc: RunAccumulator = {
    prompt: undefined,
    promptFile: undefined,
    json: false,
    interactive: undefined,
    maxTurns: undefined,
    sessionId: undefined,
    transport: 'inproc',
    error: undefined,
  };
  let index = 0;
  while (index < argv.length) {
    const token = argv[index] ?? '';
    if (token.startsWith('-')) {
      index = parseRunFlag(acc, argv, index);
      continue;
    }
    // 位置参数即任务本身。多给一个不是"拼起来"，是用户搞错了——
    // 悄悄拼接会让引号写漏的那次运行跑一个和用户以为的不一样的任务。
    acc.error = acc.prompt === undefined ? acc.error : `run 只接受一个任务描述：${token}`;
    acc.prompt = acc.prompt ?? token;
    index += 1;
  }
  if (acc.error !== undefined) {
    return usageError(acc.error);
  }
  if (acc.prompt !== undefined && acc.promptFile !== undefined) {
    return usageError('任务描述与 -p 只能给一个');
  }
  return {
    kind: 'run',
    prompt: acc.prompt,
    promptFile: acc.promptFile,
    json: acc.json,
    interactive: acc.interactive,
    maxTurns: acc.maxTurns,
    sessionId: acc.sessionId,
    transport: acc.transport,
    ...(acc.agent === undefined ? {} : { agent: acc.agent }),
    ...(acc.project === undefined ? {} : { project: acc.project }),
    ...(acc.authorizeExternalTask === undefined
      ? {}
      : { authorizeExternalTask: acc.authorizeExternalTask }),
  };
}

/**
 * `report <runId> [--out <路径>] [--include-files]`。
 *
 * `--include-files` 是**一个显式开关，没有反向开关**：默认不含正文这件事
 * 不该有第二种表达方式，`--no-include-files` 只会让人以为存在某个会打开它的配置。
 */
function parseReport(argv: readonly string[]): ParsedCommand {
  const runId = argv[0];
  if (runId === undefined || runId.startsWith('-')) {
    return usageError('report 需要一个运行标识');
  }
  let out: string | undefined;
  let includeFiles = false;
  let index = 1;
  while (index < argv.length) {
    const token = argv[index] ?? '';
    if (token === '--include-files') {
      includeFiles = true;
      index += 1;
      continue;
    }
    if (token === '--out') {
      out = valueAt(argv, index + 1);
      if (out === undefined) {
        return usageError('--out 需要一个文件路径');
      }
      index += 2;
      continue;
    }
    return usageError(`未知参数：${token}`);
  }
  return { kind: 'report', runId, out, includeFiles };
}

/**
 * `daemon start|status|stop|uninstall`。
 *
 * **不给动作是参数错误，不猜一个默认动作**：最像默认值的那个是 `start`，而猜错的
 * 后果是用户敲一下 `topos daemon` 就在机器上留下一个常驻进程。
 */
function parseDaemon(argv: readonly string[]): ParsedCommand {
  const action = argv[0];
  if (action === undefined || !(DAEMON_ACTIONS as readonly string[]).includes(action)) {
    return usageError(
      `daemon 只有 ${DAEMON_ACTIONS.join(' / ')} 四个子命令，收到：${action ?? '（空）'}`,
    );
  }
  return argv.length > 1
    ? usageError(`未知参数：${String(argv[1])}`)
    : { kind: 'daemon', action: action as DaemonAction };
}

/**
 * 新建那条路的说明，**逐行给出**。
 *
 * ## 为什么是"逐行"而不是一句
 *
 * 两个消费者要的排版不同：`parseAutomation` 那一路把它接在一句话后面，要的是**连成
 * 一句**；`dispatch.ts` 的 `USAGE` 要的是按帮助文本自己那一列缩进**分行摆**。给成一句
 * 再让 `USAGE` 自己去折，折出来的就是第二份手抄件——**而那正是此前的实际状况**：
 * 这里写着"只有这一份"，`USAGE` 里却躺着一份措辞不同的（"请在会话中直接向模型提出"），
 * 注释把一个当时就存在的现状描述成了已经消除的历史。
 *
 * 两处各写一遍的下场很具体：`--help` 里说一句，而真敲了 `add` 的人收到另一句措辞、
 * 甚至另一条命令，没有任何一处说得出哪一句才算数。
 */
export {
  AUTOMATION_CREATE_HINT_LINES,
  AUTOMATION_CREATE_HINT,
} from '@topos/plugin-automation/node/cli-hints';

/**
 * `automation list | show|rm|enable|disable <标识>`。
 *
 * **`add` 单独回答**，不并进"认不出这个动作"那一档：那一句在字面上没错，但用户读完
 * 仍然不知道下一步，而这条命令恰恰是他此刻最可能敲的那一个。
 */
function parseAutomation(argv: readonly string[]): ParsedCommand {
  const action = argv[0];
  if (action === 'add' || action === 'new' || action === 'create') {
    return usageError(`automation 没有 ${action} 子命令。${AUTOMATION_CREATE_HINT}`);
  }
  if (action === undefined || !(AUTOMATION_ACTIONS as readonly string[]).includes(action)) {
    return usageError(
      `automation 只有 ${AUTOMATION_ACTIONS.join(' / ')} 五个子命令，收到：${action ?? '（空）'}`,
    );
  }
  if (action === 'list') {
    return argv.length > 1
      ? usageError(`未知参数：${String(argv[1])}`)
      : { kind: 'automation', action: 'list' };
  }
  const taskId = argv[1];
  if (taskId === undefined || taskId.startsWith('-')) {
    // 缺标识**不退化成"对全部执行"**：`rm` 那一路上，猜错的代价是把用户全部任务删光。
    return usageError(`automation ${action} 需要一个定时任务标识`);
  }
  return argv.length > 2
    ? usageError(`未知参数：${String(argv[2])}`)
    : { kind: 'automation', action: action as AutomationTargetAction, taskId };
}

function parseWs(argv: readonly string[]): ParsedCommand {
  const action = argv[0];
  const target = argv[1];
  if (action === 'list') {
    return { kind: 'ws', action: 'list' };
  }
  if (action === 'use' || action === 'new') {
    return target === undefined || target.startsWith('-')
      ? usageError(`ws ${action} 需要一个工作区标识`)
      : { kind: 'ws', action, workspaceId: target };
  }
  return usageError(`ws 只有 list / use / new 三个子命令，收到：${action ?? '（空）'}`);
}

/** `artifact list` 的四个筛选开关。认不出的开关是参数错误，不静默忽略。 */
function parseArtifactList(argv: readonly string[]): ParsedCommand {
  const filter = {
    runId: undefined as string | undefined,
    artifactKind: undefined as string | undefined,
    label: undefined as string | undefined,
    history: false,
  };
  const takers: Readonly<Record<string, 'runId' | 'artifactKind' | 'label'>> = {
    '--run': 'runId',
    '--kind': 'artifactKind',
    '--label': 'label',
  };
  let index = 0;
  while (index < argv.length) {
    const token = argv[index] ?? '';
    if (token === '--history') {
      filter.history = true;
      index += 1;
      continue;
    }
    const field = takers[token];
    if (field === undefined) {
      return usageError(`未知参数：${token}`);
    }
    const value = valueAt(argv, index + 1);
    if (value === undefined) {
      return usageError(`${token} 需要一个值`);
    }
    filter[field] = value;
    index += 2;
  }
  return { kind: 'artifact', action: 'list', filter };
}

/**
 * `artifact show|get <id>`。
 *
 * **缺标识一律是参数错误**，不给"默认取最近那一件"的猜测：猜错的后果是用户
 * 把一件不相干的东西取到了本地，而他以为自己拿到的是刚才那一份。
 */
function parseArtifactTarget(action: 'show' | 'get', argv: readonly string[]): ParsedCommand {
  const id = argv[0];
  if (id === undefined || id.startsWith('-')) {
    return usageError(`artifact ${action} 需要一个产物标识`);
  }
  if (action === 'show') {
    return argv.length > 1
      ? usageError(`未知参数：${String(argv[1])}`)
      : { kind: 'artifact', action: 'show', id };
  }
  let out: string | undefined;
  let index = 1;
  while (index < argv.length) {
    const token = argv[index] ?? '';
    if (token !== '-o' && token !== '--out') {
      return usageError(`未知参数：${token}`);
    }
    out = valueAt(argv, index + 1);
    if (out === undefined) {
      return usageError(`${token} 需要一个目录`);
    }
    index += 2;
  }
  return { kind: 'artifact', action: 'get', id, out };
}

function parseArtifact(argv: readonly string[]): ParsedCommand {
  const action = argv[0];
  const rest = argv.slice(1);
  if (action === 'list') {
    return parseArtifactList(rest);
  }
  if (action === 'show' || action === 'get') {
    return parseArtifactTarget(action, rest);
  }
  return usageError(`artifact 只有 list / show / get 三个子命令，收到：${action ?? '（空）'}`);
}

/**
 * `library [--search <q>] [--all]`。**缺省浏览当前工作空间的全部**。
 *
 * `--all` 跨所有工作空间——与桌面端的 `library.search-all` 是同一个能力：用户问的是
 * "我做过的那份东西在哪"，而他多半忘了那是在哪个空间里做的。
 */
function parseLibrary(argv: readonly string[]): ParsedCommand {
  let search: string | undefined;
  let all = false;
  let index = 0;
  while (index < argv.length) {
    const token = argv[index] ?? '';
    if (token === '--all') {
      all = true;
      index += 1;
      continue;
    }
    if (token !== '--search') {
      return usageError(`未知参数：${token}`);
    }
    search = valueAt(argv, index + 1);
    if (search === undefined) {
      // 当成空串就等于"搜了个寂寞却列出全部"，而用户以为自己收窄了。
      return usageError('--search 需要一个检索词');
    }
    index += 2;
  }
  return { kind: 'library', search, all };
}

/** `skill list | add <源> [--as <名>] [--force] | remove <名>`。 */
function parseSkill(argv: readonly string[]): ParsedCommand {
  const action = argv[0];
  if (action === 'list') {
    return { kind: 'skill', action: 'list' };
  }
  if (action === 'remove') {
    const name = argv[1];
    return name === undefined || name.startsWith('-')
      ? usageError('skill remove 需要一个技能名')
      : { kind: 'skill', action: 'remove', name };
  }
  if (action !== 'add') {
    return usageError(`skill 只有 list / add / remove 三个子命令，收到：${action ?? '（空）'}`);
  }
  const source = argv[1];
  if (source === undefined || source.startsWith('-')) {
    return usageError('skill add 需要一个目录或 git 地址');
  }
  let as: string | undefined;
  let force = false;
  let index = 2;
  while (index < argv.length) {
    const token = argv[index] ?? '';
    if (token === '--force') {
      force = true;
      index += 1;
      continue;
    }
    if (token !== '--as') {
      return usageError(`未知参数：${token}`);
    }
    as = valueAt(argv, index + 1);
    if (as === undefined) {
      // 当成空串会让技能装到一个名字为空的目录下，而那时模型一条都看不见。
      return usageError('--as 需要一个技能名');
    }
    index += 2;
  }
  return { kind: 'skill', action: 'add', source, as, force };
}

/**
 * `expert|workflow list | show <名>`。
 *
 * 两者共用一个解析器**不是为了省几行**：它们的子命令面必须一模一样，各写一份的话，
 * 迟早出现「`expert show` 少给名字是参数错误，而 `workflow show` 列出了全部」这种
 * 只在一条路径上成立的行为。
 *
 * **没有 `add` / `remove`**：专家与流程是用户自己写的两种文件，没有"市场"这一说。
 */
function parseAsset(kind: 'expert' | 'workflow', argv: readonly string[]): ParsedCommand {
  const action = argv[0];
  if (action === 'list') {
    return argv.length > 1 ? usageError(`未知参数：${String(argv[1])}`) : { kind, action: 'list' };
  }
  if (action !== 'show') {
    return usageError(`${kind} 只有 list / show 两个子命令，收到：${action ?? '（空）'}`);
  }
  const name = argv[1];
  // 缺名字**不退化成列出全部**：那会让一次手滑打出一屏东西，而用户以为自己在看某一份。
  return name === undefined || name.startsWith('-')
    ? usageError(`${kind} show 需要一个名字`)
    : { kind, action: 'show', name };
}

export function parseArgs(argv: readonly string[]): ParsedCommand {
  const first = argv[0];
  if (first === '--version' || first === '-v') {
    return { kind: 'version' };
  }
  if (first === '--help' || first === '-h') {
    return { kind: 'help' };
  }
  // **裸 `topos` 就是持续会话**（`topos run` 不给任务的同义词）。
  //
  // 它此前打的是用法，而那个形状是被一条早期用例反推出来的，不是产品意图：
  // 一个持续会话形态的工具，最常敲的那一下必须直接进会话；用法归 `--help`。
  // 真的没有交互终端时它仍然落回参数错误（见 `run.ts` 的分岔），
  // 因为持续会话总得有个输入端。
  if (first === undefined) {
    return parseRun([]);
  }
  const rest = argv.slice(1);
  if (first === 'run') {
    return parseRun(rest);
  }
  if (first === 'replay') {
    const sessionId = rest[0];
    return sessionId === undefined || sessionId.startsWith('-')
      ? usageError('replay 需要一个会话标识')
      : { kind: 'replay', sessionId };
  }
  if (first === 'report') {
    return parseReport(rest);
  }
  if (first === 'doctor') {
    return { kind: 'doctor' };
  }
  if (first === 'init') {
    return { kind: 'init' };
  }
  if (first === 'skill') {
    return parseSkill(rest);
  }
  return parseStructuredCommand(first, rest);
}

function parseStructuredCommand(first: string, rest: readonly string[]): ParsedCommand {
  if (first === 'external-agent') {
    return parseExternalArgs(rest);
  }
  if (first === 'expert' || first === 'workflow') {
    return parseAsset(first, rest);
  }
  if (first === 'daemon') {
    return parseDaemon(rest);
  }
  if (first === 'automation') {
    return parseAutomation(rest);
  }
  if (first === 'ws') {
    return parseWs(rest);
  }
  if (first === 'artifact') {
    return parseArtifact(rest);
  }
  if (first === 'library') {
    return parseLibrary(rest);
  }
  if (first === 'mcp') {
    return parseMcpArgs(rest);
  }
  return usageError(`未知命令：${first}`);
}

function parseExternalRunFlag(
  acc: RunAccumulator,
  token: string,
  take: () => string | undefined,
  index: number,
): number | undefined {
  if (token === '--agent' || token === '--project') {
    const value = take();
    if (value === undefined) {
      acc.error = `${token} 需要一个值`;
    } else if (token === '--agent') {
      acc.agent = value;
    } else {
      acc.project = value;
    }
    return index + 2;
  }
  if (token === '--authorize-external-task') {
    acc.authorizeExternalTask = true;
    return index + 1;
  }
  return undefined;
}

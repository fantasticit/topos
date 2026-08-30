/**
 * 斜杠命令：注册表与分派（design D3）。
 *
 * 一条铁律写在最前面：**以斜杠开头且匹配已注册命令的输入，在发出去之前就被拦下，
 * 既不进模型历史，也不写会话日志。** 它们是对工具本身的操作（换模型、看用量、
 * 开新会话），混进对话历史，模型会开始解释自己看到的命令，而用户看到的是一段
 * 莫名其妙的回答。拦截点只有一处——`resolveInput`，因此这条纪律是结构性的：
 * 循环层拿到 `command` 就不会去起运行。
 *
 * 另一半同样重要：**匹配不上的斜杠输入不许被静默吞掉。** 以斜杠开头的正常句子
 * （少见但存在，比如问一个绝对路径）会被误判成命令，而"什么都没发生"是最坏的
 * 反馈——用户会以为自己敲错了命令，反复重试一句本该直接发出去的话。因此它按普通
 * 输入发给模型，并且界面明说它被当成了什么。
 *
 * ## 插件贡献的那一批，两个"不"仍然成立
 *
 * 插件命令只有一个动作（`send` / `insert`），它们在 `resolveInput` 里**当场化成文本**：
 * `send` 变成一次普通用户输入（`plain`），`insert` 变成交给界面层的一段待编辑内容。
 * 于是**被拦下的仍然是命令那一行本身**——`/x …` 既不进模型历史也不写会话日志；
 * 发出去的是它展开的文本，而那本来就是一次用户输入，本来就该进历史、该写日志。
 * 拦截点也仍然只有 `resolveInput` 一处：合表不新增第二个分派口。
 */
/*
 * **走窄入口 `@topos/core/plugin-commands`，不走根入口。**
 *
 * 两个理由，各自都够：
 *
 *  1. **两个宿主必须是同一条路。** 桌面端跑在 webview 里，根入口一路带出 `loader.ts` /
 *     `trust.ts` 的读盘路径，它引不动——于是它只能走这个窄入口。命令行若走根入口，
 *     "同一份实现"就只是巧合，而巧合会在某天有人往根入口加一层包装时结束。
 *  2. **包公开面是逐项报备的**（`test/package/out-of-scope.test.ts`）。为了让命令行
 *     引得到而把这批东西挂上根入口，等于让一件宿主内部的事去扩大 core 的对外承诺。
 */
import {
  expandCommandTemplate,
  resolvePluginCommands,
  type PluginCommandSource,
  type RejectedPluginCommand,
  type ResolvedPluginCommand,
} from '@topos/core/plugin-commands';

import { contextUsage, formatContextUsage } from '../render/usage.js';
import type { UsageSettings } from '../render/usage.js';

import type { ReplStateStore } from './state.js';
import type { ReplSession } from './types.js';

/** 命令能拿到的全部东西。**没有传输、没有帧**——它们不与运行发生关系。 */
export interface SlashContext {
  readonly out: (text: string) => void;
  readonly session: ReplSession;
  readonly state: ReplStateStore;
  /**
   * 这一场对话认得的**全部**命令：内置那几条 + 插件贡献的那些。
   *
   * **必须由外面传进来，不许有缺省值。** `/help` 从前在自己内部念内置那张表，
   * 于是插件命令一条都列不出来——而不会有任何一处报错。放进上下文之后，
   * 漏接是编译错误。
   */
  readonly commands: readonly SlashEntry[];
  /** 清屏。**只动屏幕**，不动会话与历史（见 `/clear` 与 `/new` 的区别）。 */
  readonly clearScreen: () => void;
  /**
   * 用量口径与窗口。**缺省即两者都没配**，此时既不给合计也不给百分比。
   *
   * 它必须与状态栏用同一份设置：两处各说各的，`/context` 报一个数、
   * 状态栏报另一个，用户没有任何办法判断该信哪一个。
   */
  readonly settings?: UsageSettings | undefined;
}

/** 命令执行完之后循环该干什么。 */
export type SlashOutcome = 'handled' | 'exit';

export interface SlashCommand {
  /** 不含斜杠的名字。 */
  readonly name: string;
  /** 一行说明。`/help` 与键入 `/` 时的清单共用它——两处措辞不该有第二个来源。 */
  readonly summary: string;
  /** 参数提示，无参数的命令缺省。 */
  readonly argHint?: string;
  run(args: string, context: SlashContext): Promise<SlashOutcome> | SlashOutcome;
}

/**
 * 命令表里的一条。**两种来源、一张表**：内置的自带执行体，插件贡献的只有一个动作。
 *
 * 不把插件命令硬塞成 `SlashCommand`（给它编一个 `run`）：那样一来"这一条是谁给的"
 * 在表里就消失了，而清单要说得出提供方，撞名裁决也要按提供方报。
 */
export type SlashEntry =
  | { readonly kind: 'builtin'; readonly command: SlashCommand }
  | { readonly kind: 'plugin'; readonly command: ResolvedPluginCommand };

/** 清单只需要这三样，两种来源都有。 */
interface CommandFace {
  readonly name: string;
  readonly summary: string;
  readonly argHint?: string | undefined;
}

function label(command: CommandFace): string {
  return command.argHint === undefined ? `/${command.name}` : `/${command.name} ${command.argHint}`;
}

/** 东亚宽字符。`padEnd` 按码元算，一行里有中文就会排歪——清单是要被扫读的。 */
const WIDE = /[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︰-﹯＀-｠￠-￦]/u;

function widthOf(text: string): number {
  let width = 0;
  for (const character of text) {
    width += WIDE.test(character) ? 2 : 1;
  }
  return width;
}

/**
 * 命令清单的可读形态。**发现性靠界面**，因此它同时供 `/help` 与键入 `/` 使用。
 *
 * **命令表是必填参数**：给它一个"缺省即内置那几条"，插件命令会在两处清单里同时
 * 消失，而两处都不会报错。
 */
export function commandListing(entries: readonly SlashEntry[]): readonly string[] {
  const width = Math.max(...entries.map((entry) => widthOf(label(entry.command))));
  return entries.map((entry) => {
    const text = label(entry.command);
    return `  ${text}${' '.repeat(width - widthOf(text))}  ${entry.command.summary}`;
  });
}

const help: SlashCommand = {
  name: 'help',
  summary: '列出全部命令',
  run(_args, context) {
    context.out('可用命令：');
    for (const line of commandListing(context.commands)) {
      context.out(line);
    }
    // 这一句不是客套：它是"未注册的斜杠输入会被当成普通话发出去"这条规矩的说明书。
    context.out('  其余以 / 开头的输入会原样发给模型。');
    return 'handled';
  },
};

/**
 * `/new`：**归档当前会话，开一个新的**。
 *
 * 与 `/clear` 的区别必须在措辞里说死，且不对称的那一侧要说得更重：
 * 以为清了屏其实清了历史，会把一场做到一半的工作抹掉，而反过来只是多按一次键。
 */
const newSession: SlashCommand = {
  name: 'new',
  summary: '归档当前会话并新开一个：历史清空，模型从零开始',
  async run(_args, context) {
    const archived = context.session.sessionId;
    const opened = await context.session.renew();
    context.state.reset();
    context.out(`已归档会话 ${archived}，新会话 ${opened}。`);
    context.out('历史已清空：模型从零开始，此前说过的话它都看不到了。');
    return 'handled' as const;
  },
};

/** `/clear`：**只清屏**。会话与历史一个字都不动。 */
const clear: SlashCommand = {
  name: 'clear',
  summary: '只清屏：会话与历史保持不变',
  run(_args, context) {
    context.clearScreen();
    context.out('已清屏。会话与历史保持不变——要清空历史请用 /new。');
    return 'handled';
  },
};

const model: SlashCommand = {
  name: 'model',
  summary: '显示当前模型；带参数则切换',
  argHint: '[名称]',
  run(args, context) {
    const wanted = args.trim();
    if (wanted === '') {
      context.out(`当前模型：${context.session.modelName}`);
      return 'handled';
    }
    const previous = context.session.modelName;
    context.session.useModel(wanted);
    // 下一轮才生效说清楚：正在跑的那一轮已经把模型名交给端点了，改不回来。
    context.out(`模型已切换：${previous} → ${wanted}（下一轮起生效）。`);
    return 'handled';
  },
};

/**
 * `/context`：上下文用量与构成。
 *
 * **窗口与口径都由配置说了算，一个都不猜**（design D5）：模型的上下文窗口大小
 * 协议里没有、端点也不一定给；输入用量的口径两种端点都有。没配就照实说没配，
 * 而不是猜一个去算比例——一个错的比例会让人在还早的时候就开始压缩，
 * 或者在快撑爆时以为还很宽裕。
 */
const context: SlashCommand = {
  name: 'context',
  summary: '本会话的上下文用量与构成',
  run(_args, ctx) {
    const facts = ctx.state.facts;
    const settings: UsageSettings = ctx.settings ?? { scope: undefined, window: undefined };
    ctx.out(
      `会话 ${ctx.session.sessionId} · 工作区 ${ctx.session.workspaceId} · 模型 ${ctx.session.modelName}`,
    );
    ctx.out(`已跑 ${facts.rounds} 轮（模型轮次 ${facts.usage.turns}）`);
    ctx.out(
      `入 ${facts.usage.inputTokens} / 出 ${facts.usage.outputTokens} token · ` +
        `缓存读 ${facts.usage.cacheReadTokens} / 写 ${facts.usage.cacheWriteTokens}`,
    );
    // 与状态栏共用同一个算法与同一份设置：两处各算各的，用户没法判断该信哪一个。
    ctx.out(`上下文：${formatContextUsage(contextUsage(facts.usage, settings))}`);
    if (settings.window === undefined) {
      ctx.out(`上下文窗口大小未配置（${WINDOW_ENV}）：这里不猜一个窗口去算比例。`);
    }
    if (settings.scope === undefined) {
      ctx.out(`用量口径未声明（${SCOPE_ENV}）：入与缓存读分列，不给合计。`);
    }
    return 'handled';
  },
};

/**
 * 两个环境变量名写成常量，是为了让提示里那句"去配它"**能被照着敲**。
 *
 * 不从 `commands/config.ts` 引：那是命令层，而斜杠命令属于会话层——
 * 反向依赖会把"读环境"这件事拖进一个不该认识环境的地方。
 */
const WINDOW_ENV = 'TOPOS_MODEL_CONTEXT_WINDOW';
const SCOPE_ENV = 'TOPOS_MODEL_USAGE_SCOPE';

const workspace: SlashCommand = {
  name: 'ws',
  summary: '查看工作区；带参数则切换（会话随之新开）',
  argHint: '[标识]',
  async run(args, ctx): Promise<SlashOutcome> {
    const wanted = args.trim();
    if (wanted === '') {
      const ids = await ctx.session.listWorkspaces();
      if (ids.length === 0) {
        ctx.out('还没有任何工作区。');
        return 'handled';
      }
      for (const id of ids) {
        ctx.out(`${id === ctx.session.workspaceId ? '*' : ' '} ${id}`);
      }
      return 'handled';
    }
    try {
      await ctx.session.useWorkspace(wanted);
      ctx.state.reset();
      // 会话挂在工作区之下，换了工作区还留在旧会话上说不通——如实说出后果。
      ctx.out(`已切到工作区 ${wanted}，并新开会话 ${ctx.session.sessionId}（历史已清空）。`);
    } catch (error: unknown) {
      ctx.out(`切换失败：${error instanceof Error ? error.message : String(error)}`);
    }
    return 'handled';
  },
};

const exit: SlashCommand = {
  name: 'exit',
  summary: '退出',
  run(_args, ctx) {
    ctx.out('再见。');
    return 'exit';
  },
};

/**
 * **内置**命令。**顺序即清单顺序**：常用的在前，破坏性的挨着它的近邻好被区分。
 *
 * 这不是"全部命令"——插件还会贡献一批，合表见 `composeSlashCommands`。
 * 分派与两处清单认的都是那张合成表，谁都不许直接念这一条。
 */
export const SLASH_COMMANDS: readonly SlashCommand[] = [
  help,
  newSession,
  clear,
  model,
  context,
  workspace,
  exit,
];

// ── 合成表 ────────────────────────────────────────────────────────────────

/** 合表要知道的两件事：谁贡献了什么，以及这台机器上装着哪些技能。 */
export interface SlashCompositionRequest {
  readonly sources: readonly PluginCommandSource[];
  /**
   * 已安装技能的名字。**与技能撞名时命令不装**——技能是用户自己装的，优先级更高。
   *
   * 由装配层给：只有它手里才有"这台机器上装着哪些技能"。给不出来时传空数组，
   * 后果是明确的（那一类撞名不判），而不是拿一份猜的名单去拒真命令。
   */
  readonly skills: readonly string[];
}

export interface SlashComposition {
  readonly entries: readonly SlashEntry[];
  /** 没能装上的那些。**必须说给用户听**：静默不装是这里唯一不可接受的处置。 */
  readonly rejected: readonly RejectedPluginCommand[];
}

/**
 * 内置那几条 + 插件贡献的那些，合成这一场对话认得的整张表。
 *
 * 三条重名裁决（内置不可被覆盖、两插件撞名两个都不装、与技能撞名则命令不装）
 * **一条都不在这里判**，全部交给 core 的 `resolvePluginCommands`。理由是宿主有两个：
 * 各判各的，同一个插件在命令行与桌面上生效与否会不一样，而两边都不报错。
 */
export function composeSlashCommands(request: SlashCompositionRequest): SlashComposition {
  const resolution = resolvePluginCommands({
    builtins: SLASH_COMMANDS.map((command) => command.name),
    skills: request.skills,
    sources: request.sources,
  });
  return {
    entries: [
      ...SLASH_COMMANDS.map((command): SlashEntry => ({ kind: 'builtin', command })),
      ...resolution.commands.map((command): SlashEntry => ({ kind: 'plugin', command })),
    ],
    rejected: resolution.rejected,
  };
}

/** 一行输入被解读成什么。 */
export type SlashInput =
  | { readonly kind: 'command'; readonly command: SlashCommand; readonly args: string }
  /**
   * 插件命令的 `insert` 动作：**展开好的一段文本，但不发送**。
   *
   * 与 `send` 分家的理由就是这个"不"：`send` 展开完就是一次普通用户输入，
   * 因此它直接以 `plain` 出现在这里、天然走完既有的发送路径；`insert` 要的是
   * 填进输入框等用户改，那是界面层的事，循环层没有资格替他按下回车。
   */
  | { readonly kind: 'insert'; readonly text: string }
  /** 光一个斜杠：**列出命令**。命令的发现性靠界面，不靠文档。 */
  | { readonly kind: 'listing' }
  /**
   * 以斜杠开头但没有对应命令。
   *
   * **它是普通输入**（`text` 原样保留斜杠），只是循环层要先把 `name` 说出来，
   * 让用户看得出它被当成了什么。静默吞掉是这里唯一不可接受的处置。
   */
  | { readonly kind: 'unregistered'; readonly name: string; readonly text: string }
  | { readonly kind: 'plain'; readonly text: string };

/**
 * **拦截点只有这一处**，因此那条铁律是结构性的（见文件头）。
 *
 * 命令表是必填参数：给它一个缺省值，循环层漏接时插件命令会被整批当成"未注册"
 * 发给模型，而不会有任何一处报错。
 */
export function resolveInput(line: string, entries: readonly SlashEntry[]): SlashInput {
  const text = line.trim();
  if (!text.startsWith('/')) {
    return { kind: 'plain', text };
  }
  if (text === '/') {
    return { kind: 'listing' };
  }
  const separator = text.search(/\s/u);
  const name = (separator === -1 ? text : text.slice(0, separator)).slice(1);
  const args = separator === -1 ? '' : text.slice(separator + 1);
  const entry = entries.find((each) => each.command.name === name);
  if (entry === undefined) {
    return { kind: 'unregistered', name, text };
  }
  if (entry.kind === 'builtin') {
    return { kind: 'command', command: entry.command, args };
  }
  // 插件命令**在这里就化成文本**：`send` 是一次普通用户输入（它本来就该进历史、
  // 该写日志），`insert` 交给界面层。被拦下的是命令那一行本身，两个"不"因此不受影响。
  const action = entry.command.action;
  const expanded = expandCommandTemplate(action.template, args);
  return action.kind === 'send'
    ? { kind: 'plain', text: expanded }
    : { kind: 'insert', text: expanded };
}

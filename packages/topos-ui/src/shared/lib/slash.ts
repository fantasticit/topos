import {
  expandCommandTemplate,
  type CommandAction,
  type PluginCommand,
} from '@topos/core/plugin-commands';

/**
 * 命令动作的闭集与一条界面认得的斜杠命令。**它们就是 core 的那两个类型，不是照它们
 * 抄的一份。**
 *
 * 这里从前是一份刻意的镜像：`plugin/commands.ts` 当时只从 `@topos/core` 的**根入口**
 * 转出，而界面进程引不动根入口——它的 `plugin/index.ts` 一路带出 `loader.ts` /
 * `trust.ts` 那两条读盘的路，本包的层边界与 ESLint 也把 `@topos/core` 这个名字明令
 * 挡在门外（只许走子路径）。那份镜像连同 `{args}` 展开的四条边界一起写了两遍，
 * 而**两份实现必然分叉**：分叉的现象是用户在桌面端敲的命令展开成一种文本、在命令行
 * 敲同一条展开成另一种，且没有任何一处会红。
 *
 * 现在 core 开了 `@topos/core/plugin-commands` 这个浏览器安全的窄入口（模块图闭包只
 * 有 `plugin/commands.ts` 与 `plugin/types.ts`，一条读盘的边都不带，守在
 * `topos-core/test/package/browser-safe-entries.test.ts`），镜像整个删掉。
 *
 * 本地名字留着，是因为界面这一侧的词是"斜杠命令"而不是"插件命令"——**留的是名字，
 * 不是第二份定义**。
 */
export type SlashCommandAction = CommandAction;
export type SlashCommand = PluginCommand;

export type SlashInput =
  | { readonly kind: 'command'; readonly command: SlashCommand; readonly args: string }
  | { readonly kind: 'listing' }
  | { readonly kind: 'unregistered'; readonly name: string; readonly text: string }
  | { readonly kind: 'plain'; readonly text: string };

/**
 * 这一行是什么。
 *
 * **命令表是必填的**，没有缺省值——从前那个 `SLASH_COMMANDS = []` 的缺省是个陷阱：
 * 漏接的调用点会静静地把每一条插件命令判成"未注册"，然后原样发给模型，而不会有
 * 任何一处报错。删掉缺省之后，漏接是编译错误（命令行那一侧同一条裁决，design §8.1）。
 */
export function resolveSlash(line: string, commands: readonly SlashCommand[]): SlashInput {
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
  const found = commands.find((command) => command.name === name);
  if (found !== undefined) {
    return { kind: 'command', command: found, args };
  }
  return { kind: 'unregistered', name, text };
}

/**
 * **历史渲染用的命令表，恒空。**
 *
 * 不是"暂时还没接上"，是裁决（design §3 桌面端一节）：`skillCapsuleOf` 决定的是
 * 一条**已经发生过的**用户消息在转录里长什么样，而它必须与"此刻装着哪些插件"无关。
 * 接上活表的后果是同一条历史在装 / 不装某插件时渲染成两样——一次是技能芯片，
 * 一次是裸文本——且不会有任何一处报错。
 */
const HISTORY_COMMANDS: readonly SlashCommand[] = [];

/**
 * 老日志里那种 `/<技能> 正文` 的胶囊。
 *
 * **签名上没有命令表**，那是上面那条裁决的结构保证：调用方连"把活表递进来"这个
 * 动作都做不出来。要看输入时的判定，走 `resolveSlash` / `slashSubmissionOf`。
 */
export function skillCapsuleOf(
  text: string,
): { readonly skillId: string; readonly rest: string } | undefined {
  const slash = resolveSlash(text, HISTORY_COMMANDS);
  if (slash.kind !== 'unregistered') {
    return undefined;
  }
  return {
    skillId: slash.name,
    rest: slash.text.slice(`/${slash.name}`.length).trim(),
  };
}

/**
 * 这一刻真正生效的命令表。
 *
 * **与已安装技能撞名的命令整条不装**（design §3 桌面端一节的第三条裁决）：技能是
 * 用户自己装的，优先级更高。这一道判定在**界面这一侧**再做一次，不是与 core 的
 * `resolvePluginCommands` 重复——那一次发生在插件装载那一刻，用的是当时的技能名单；
 * 而桌面端的技能名单是活的（用户随时装一份新技能，模型也能在会话中途装），
 * 一条装载时不冲突的命令五分钟后就可能吞掉一份新技能。
 *
 * **清单与提交路径必须吃同一份产物**，否则会出现"清单上没有这条命令，敲下去却被它
 * 拦了"这种没人说得清的状态。
 */
export function composeSlashCommands(
  commands: readonly SlashCommand[],
  skillIds: readonly string[],
): readonly SlashCommand[] {
  return commands.filter((command) => !skillIds.includes(command.name));
}

/**
 * 这一次提交该发生什么。**「拦下命令、不发给模型」这条通道就落在这里。**
 *
 * 两条动作最终产生的都是"用户输入"，本来就该进模型历史、该写会话日志——被拦下的是
 * **命令本身**，发出去的是它展开的文本。
 *
 * **认不出来的斜杠输入按普通输入发出去**（`repl/commands.ts` 那条铁律的第二半）：
 * 静默吞掉一句用户刚敲的话，是这里最坏的处置。
 */
export type SlashSubmission =
  { readonly on: 'send'; readonly text: string } | { readonly on: 'insert'; readonly text: string };

export function slashSubmissionOf(
  text: string,
  commands: readonly SlashCommand[],
): SlashSubmission {
  const slash = resolveSlash(text, commands);
  if (slash.kind !== 'command') {
    return { on: 'send', text };
  }
  // 展开走 core 那一份（四条边界的理由写在 `expandCommandTemplate` 的注释里）：
  // 两个宿主必须对同一条命令展开出同一段文本，各展开各的会分叉且不会有一处报错。
  const body = expandCommandTemplate(slash.command.action.template, slash.args);
  /*
   * **展开成空串的那一条，按未注册办。**
   *
   * 它真会发生：一条透传型命令（`template: '{args}'`）后面不带参数，`{args}` 代入空串，
   * `parts.join('').trim()` 就是 `''`。而 `commandOf` 只校验模板非空，从不校验**展开
   * 结果**非空——命令本身完全合法，是这一次输入让它展开成了什么都没有。
   *
   * 不拦的话两条动作各有各的坏法，且都撞在本函数上面那条铁律上：
   *
   *  - `send`：`onSend` 收到 `text: ''`，输入框被清空——**一条空消息发给了模型，
   *    用户刚敲的那句话没了**，屏幕上、日志里都没有一个字说明去哪了。
   *  - `insert`：`setText('')` 让 tiptap 拿到一个空文本节点，ProseMirror 当场
   *    `RangeError: Empty text nodes are not allowed`。tiptap 内部接住了，于是
   *    **什么都没发生**：不发送、不插入，唯一的痕迹是一行控制台告警。
   *
   * 处置取"原样发出去"，与认不出的斜杠输入同一档：我们唯一确知的事实就是用户敲了
   * 这一行字，而把它原样送进转录，最差不过是模型收到一句它不认识的 `/echo`——那句话
   * 看得见、留得下，用户自己也说得出下一步。**报错不是更好的选项**：它要新开一条
   * 提示通道，而且此刻并没有任何东西出错。
   */
  if (body === '') {
    return { on: 'send', text };
  }
  return slash.command.action.kind === 'insert'
    ? { on: 'insert', text: body }
    : {
        on: 'send',
        text: body,
      };
}

export interface ComposerPayload {
  readonly externalProject?: string | undefined;
  readonly workspaceId: string;
  readonly sandboxMode: SandboxChoice;
  readonly text: string;
  /**
   * 这一次用哪个模型档案。**缺省表示用全局默认**。
   *
   * 跟着提交走而不是改全局：输入框旁边那个下拉挑的是"这一段对话用它"，
   * 改全局会让用户开着的另一个会话在下一轮悄悄换掉模型。
   */
  readonly modelProfileId?: string | undefined;
  readonly thinkingValue?: string | undefined;
}

/**
 * 输入框那个盾牌菜单摆得出来的档位。**与宿主 `SANDBOX_OPTIONS` 同一套词。**
 *
 * `danger-full-access` 此前不在这里，于是运行时早就认得的那一档在桌面端**一次都
 * 选不到**——菜单里没有、类型里没有、连 `buildPayload` 都会把它打回只读。
 *
 * 它进了词汇表不代表它绕过审批：当前产品缺省是 `danger-full-access`，
 * 标准审批模式仍会在首次执行未命中规则的精确 Shell 命令前询问，
 * 且每一次运行宿主都会在帧流里留一条告警（`RUN_UNCONFINED`）。
 */
export const SANDBOX_CHOICES = ['read-only', 'workspace-write', 'danger-full-access'] as const;
export type SandboxChoice = (typeof SANDBOX_CHOICES)[number];

/**
 * 发出去之前最后过一道。
 *
 * **认不出来的档位夹回 `read-only`**——夹的是垃圾输入（状态被别处写坏、旧版本
 * 存下来的串），不是某一档。判据直接拿 `SANDBOX_CHOICES`，不再手写一串等号：
 * 手写的那一版正是漏掉新档位的地方。
 */
export function buildPayload(state: ComposerPayload): ComposerPayload {
  if ((SANDBOX_CHOICES as readonly string[]).includes(state.sandboxMode)) {
    return state;
  }
  return { ...state, sandboxMode: 'read-only' };
}

/**
 * 选中的模型档案。**没选就不带这一项**——那表示"用全局默认"。
 *
 * 带一个空串会被宿主当成点名了一个不存在的档案而报错，所以空串也算没选。
 */
export function modelChoice(id: string | null | undefined): { modelProfileId?: string } {
  return id === null || id === undefined || id === '' ? {} : { modelProfileId: id };
}

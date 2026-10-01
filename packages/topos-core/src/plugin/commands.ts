/**
 * 插件贡献的斜杠命令：**声明与闭集动作**（`topos-plugin-open-surface` design §3）。
 *
 * core 只收声明，**分派留在宿主**。命令行那条铁律（`repl/commands.ts` 文件头）有两半，
 * 两半都得靠宿主守：匹配到的命令在发出去之前就被拦下（既不进模型历史也不写会话日志），
 * 匹配不上的斜杠输入不许被静默吞掉。本文件一个都不碰——它没有输入、没有会话、
 * 没有屏幕，只回答三个纯粹的问题：**这条声明合不合法、`{args}` 怎么展开、撞名了算谁的。**
 *
 * **动作只有两种**（`send` / `insert`），且刻意不加第三种（"打开某个页面"一类）：
 * 那会把命令绑死在"这个宿主有哪些页面"上，而命令行根本没有页面。两种动作最终产生的
 * 都是"用户输入"，那本来就该进模型历史、该写会话日志——被拦下的是命令本身，
 * 发出去的是它展开的文本，铁律的两个"不"因此不受影响。
 *
 * 名字的字符集与工具名同一套（`manifest.ts` 的 `TOOL_NAME`）。这里刻意**不引**那个常量：
 * 它是清单解析的私有物，而两处的判据将来完全可能分头演化（工具名要进模型的工具表，
 * 命令名要能在一行清单里被扫读）。同一套字面量在两处各写一份并各自测，好过把一处的
 * 放宽悄悄传染到另一处。
 */
import { PluginError, type PluginId } from './types.js';

/** 命令后面那段文本在模板里的落点。 */
export const ARGS_PLACEHOLDER = '{args}';

/** 动作的闭集。**这张表就是"认识哪几种"的唯一真相**，错误提示直接念它。 */
export const COMMAND_ACTION_KINDS = ['send', 'insert'] as const;
export type CommandActionKind = (typeof COMMAND_ACTION_KINDS)[number];

export type CommandAction =
  /** 展开后当成一次普通用户输入发出去。 */
  | { readonly kind: 'send'; readonly template: string }
  /** 填进输入框，不发送。 */
  | { readonly kind: 'insert'; readonly template: string };

export interface PluginCommand {
  /** 不含斜杠的名字。 */
  readonly name: string;
  /** 一行说明。`/help` 与键入 `/` 时的清单共用它——两处措辞不该有第二个来源。 */
  readonly summary: string;
  /** 参数提示，无参数的命令缺省。 */
  readonly argHint?: string;
  readonly action: CommandAction;
}

/** 一个插件贡献的那一批。**收 `unknown`**：三方插件是运行时进来的，类型管不着它。 */
export interface PluginCommandSource {
  readonly pluginId: PluginId;
  readonly commands: readonly unknown[];
}

/** 最终生效的一条命令。**带着提供方**：插件页要说得出这条命令是谁带来的。 */
export interface ResolvedPluginCommand extends PluginCommand {
  readonly pluginId: PluginId;
}

export const COMMAND_REJECTION_CODES = [
  /** 声明本身不合法（名字、说明、动作、模板任一处）。 */
  'invalid',
  /** 与内置命令重名。 */
  'builtin-conflict',
  /** 与宿主或其它插件保留的名称重名。 */
  'reserved-conflict',
  /** 同一个名字被贡献了不止一次（跨插件，或同一个插件写了两遍）。 */
  'plugin-conflict',
] as const;
export type CommandRejectionCode = (typeof COMMAND_REJECTION_CODES)[number];

export interface RejectedPluginCommand {
  readonly pluginId: PluginId;
  /** 被拒的那条命令的名字；名字本身就读不出来时是空串。 */
  readonly name: string;
  readonly code: CommandRejectionCode;
  /**
   * **直接说给用户听的那一句**（`rules/user-facing-copy.md` 三段式：发生了什么、
   * 为什么、下一步）。
   *
   * 下一步刻意**不指向某个界面位置**：这里是 core，它不知道自己被装进了哪个宿主，
   * 而命令行根本没有页面。指一个不存在的位置比不指更糟。
   */
  readonly reason: string;
}

export interface PluginCommandRequest {
  /** 宿主内置命令的名字。**它们不可被覆盖。** */
  readonly builtins: readonly string[];
  /** 其它已启用能力保留的名字。 */
  readonly reservedNames: readonly string[];
  readonly sources: readonly PluginCommandSource[];
}

export interface PluginCommandResolution {
  readonly commands: readonly ResolvedPluginCommand[];
  readonly rejected: readonly RejectedPluginCommand[];
}

// ── 展开 ──────────────────────────────────────────────────────────────────

/**
 * 把命令后面那段文本代入模板。四条边界都在这里定死：
 *
 *  1. **参数先去首尾空白**，展开完再去一次首尾空白：`/x` 与 `/x ` 敲出来的东西
 *     不该是两段不同的文本。
 *  2. **模板里没有占位符时，参数追加在末尾**，不丢弃。丢掉用户刚敲的字是这里最坏的
 *     处置——他写 `/deploy staging`，模型收到的却是一句不带环境的"执行部署"，
 *     而没有任何一处说得出那个词去哪了。追加最差不过是句子读起来别扭，且看得见。
 *  3. **占位符出现多次时全部替换**。只换第一处会把一个字面的 `{args}` 送进模型，
 *     那比重复代入难懂得多；而作者写了两遍，本意就是两处都要。
 *  4. **超长参数不截断**。截断会让发出去的话既不是用户说的、也没有任何一处记着改在
 *     哪儿；长度该由模型端点的限制去管，不该由一个字符串替换偷偷决定。
 *
 * 用 `split` / `join` 而不是 `replaceAll`：后者会把参数里的 `$&` / `$'` 当成替换语法，
 * 用户敲进去的美元符会变成别的东西——这条不是理论上的，是 `String.prototype.replace`
 * 的既定行为。
 */
export function expandCommandTemplate(template: string, args: string): string {
  const argument = args.trim();
  const parts = template.split(ARGS_PLACEHOLDER);
  if (parts.length === 1) {
    const body = template.trim();
    return argument === '' ? body : `${body} ${argument}`;
  }
  return parts.join(argument).trim();
}

// ── 声明校验 ──────────────────────────────────────────────────────────────

/** 字母开头、字母数字下划线。与工具名同一套字面量规矩（理由见文件头）。 */
const NAME = /^[A-Za-z][A-Za-z0-9_]*$/u;

/**
 * 一行说明与参数提示里不许出现的字符：控制符（`Cc`）与格式符（`Cf`）。
 *
 * 不是排版洁癖：清单一条一行，一个换行就能让插件在屏幕上凭空多画出一行
 * `/help  列出全部命令`；而双向格式符能让一行显示成与它实际内容不同的样子。
 * 清单是用户判断"这条命令是谁给的"的唯一依据。
 */
const UNPRINTABLE = /[\p{Cc}\p{Cf}]/u;

function textProblem(value: unknown, what: string): string | undefined {
  if (typeof value !== 'string' || value.trim() === '') {
    return `${what}缺失或为空`;
  }
  if (UNPRINTABLE.test(value)) {
    return `${what}含有换行或其他不可打印字符`;
  }
  return undefined;
}

function actionProblem(value: unknown): string | undefined {
  if (typeof value !== 'object' || value === null) {
    return '命令动作缺失';
  }
  const raw = value as Record<string, unknown>;
  const kind = raw.kind;
  if (typeof kind !== 'string' || !(COMMAND_ACTION_KINDS as readonly string[]).includes(kind)) {
    return `命令动作「${String(kind)}」不在可用范围内（可用：${COMMAND_ACTION_KINDS.join(' / ')}）`;
  }
  if (typeof raw.template !== 'string' || raw.template.trim() === '') {
    return '命令模板缺失或为空';
  }
  return undefined;
}

/**
 * 声明哪里不合法。**返回的是给用户看的那半句话**，由调用方拼进三段式里。
 *
 * 合法则返回 `undefined`。这里不抛，是为了让一个插件里的一条坏声明只拖累它自己：
 * 抛出去会让同一个插件的其余命令跟着一条都装不上，而它们没有任何问题。
 */
function commandProblem(input: unknown): string | undefined {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    return '命令声明不是一个对象';
  }
  const raw = input as Record<string, unknown>;
  if (typeof raw.name !== 'string' || !NAME.test(raw.name)) {
    return `命令名称「${String(raw.name)}」不符合规范，须以字母开头，且只能包含字母、数字与下划线`;
  }
  const summary = textProblem(raw.summary, '命令说明');
  if (summary !== undefined) {
    return summary;
  }
  if (raw.argHint !== undefined) {
    const hint = textProblem(raw.argHint, '参数提示');
    if (hint !== undefined) {
      return hint;
    }
  }
  return actionProblem(raw.action);
}

function actionOf(raw: Record<string, unknown>): CommandAction {
  const action = raw.action as { kind: CommandActionKind; template: string };
  return Object.freeze(
    action.kind === 'send'
      ? ({ kind: 'send', template: action.template } as const)
      : ({ kind: 'insert', template: action.template } as const),
  );
}

function commandOf(input: unknown): PluginCommand {
  const raw = input as Record<string, unknown>;
  const base = {
    name: raw.name as string,
    summary: raw.summary as string,
    action: actionOf(raw),
  };
  return Object.freeze(typeof raw.argHint === 'string' ? { ...base, argHint: raw.argHint } : base);
}

/**
 * 读一条命令声明，**读不出来就抛**（与 `manifest.ts` 同一条规矩：不填缺省、不兜底）。
 *
 * 给注册面（`addSlashCommand`）用：那里收下的是一条一条的声明，一条坏的当场拒掉、
 * 把插件 id 写进错误，比放它进去然后在某张清单上显示成一行空白强得多。
 * 批量装配走 `resolvePluginCommands`，那里不抛。
 *
 * 错误码借 `manifest-invalid`：这就是一份读不出来的声明，与清单里那些属同一类，
 * 而错误码是个闭集，不为它单开一个。
 */
export function parsePluginCommand(input: unknown, pluginId: PluginId): PluginCommand {
  const problem = commandProblem(input);
  if (problem !== undefined) {
    throw new PluginError(
      'manifest-invalid',
      `插件 ${pluginId} 提供的斜杠命令声明不合法：${problem}。`,
      { known: [...COMMAND_ACTION_KINDS] },
    );
  }
  return commandOf(input);
}

// ── 重名裁决 ──────────────────────────────────────────────────────────────

interface Contribution {
  readonly pluginId: PluginId;
  readonly command: PluginCommand;
}

function quoted(ids: readonly PluginId[]): string {
  return ids.map((id) => `「${id}」`).join('、');
}

/**
 * 四段拒绝文案。**每一段都是三段式**：发生了什么、为什么、下一步。
 *
 * 下一步一律不指向界面位置（理由见 `RejectedPluginCommand.reason`），也不写
 * "联系技术支持"——本仓没有一处说得出支持渠道在哪。能指的只有两个真实存在的动作：
 * 停用一个插件，或者找这个插件的提供方。
 */
function builtinReason(pluginId: PluginId, name: string): string {
  return (
    `插件「${pluginId}」提供的命令「/${name}」未启用：该名称与系统内置命令重名，` +
    `而内置命令不可被替换，否则您将无法再使用它。请联系该插件的提供方更换命令名称；` +
    `内置的「/${name}」不受影响，仍可正常使用。`
  );
}

function reservedReason(pluginId: PluginId, name: string): string {
  return (
    `插件「${pluginId}」提供的命令「/${name}」未启用：该名称已由另一项启用的功能保留，` +
    `系统无法可靠判断应当执行哪一项。请停用占用该名称的功能，或联系该插件的提供方` +
    `更换命令名称，之后此命令即可生效。`
  );
}

function conflictReason(providers: readonly PluginId[], name: string, count: number): string {
  if (providers.length === 1) {
    return (
      `命令「/${name}」未启用：插件${quoted(providers)}重复声明了 ${count} 条同名命令，` +
      `无法确定应当执行哪一条。请联系该插件的提供方修正后重新安装。`
    );
  }
  return (
    `命令「/${name}」未启用：插件${quoted(providers)}都提供了同名命令，` +
    `无法确定应当执行哪一个。请停用其中一个插件，另一个插件提供的该命令即可生效。`
  );
}

function invalidReason(pluginId: PluginId, position: number, problem: string): string {
  return (
    `插件「${pluginId}」提供的第 ${position} 条命令未启用：${problem}。` +
    `请联系该插件的提供方修正后重新安装。`
  );
}

/** 一条坏声明里还能救出来的名字；救不出来是空串（它连对象都不是，或者名字不是字符串）。 */
function nameHintOf(input: unknown): string {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    return '';
  }
  const name = (input as Record<string, unknown>).name;
  return typeof name === 'string' ? name : '';
}

function collect(
  sources: readonly PluginCommandSource[],
  rejected: RejectedPluginCommand[],
): Map<string, Contribution[]> {
  const byName = new Map<string, Contribution[]>();
  for (const source of sources) {
    source.commands.forEach((each, index) => {
      const problem = commandProblem(each);
      if (problem !== undefined) {
        rejected.push({
          pluginId: source.pluginId,
          // 名字读得出来就带上：插件页要指得出被拒的是哪一条。读不出来时只能靠序号，
          // 那也正是 `invalidReason` 里写"第 N 条"的原因。
          name: nameHintOf(each),
          code: 'invalid',
          reason: invalidReason(source.pluginId, index + 1, problem),
        });
        return;
      }
      const command = commandOf(each);
      const bucket = byName.get(command.name) ?? [];
      bucket.push({ pluginId: source.pluginId, command });
      byName.set(command.name, bucket);
    });
  }
  return byName;
}

/**
 * 一个名字该不该装、不装的话理由是什么。
 *
 * **判定顺序是裁决的一部分**：内置 → 保留名 → 撞名。既撞内置又被两个插件提供时报
 * 内置，因为那是用户唯一自己救不回来的一种——另外两种都可通过停用一项能力解决。
 */
function reasonFor(
  name: string,
  entries: readonly Contribution[],
  request: PluginCommandRequest,
): { readonly code: CommandRejectionCode; readonly of: (id: PluginId) => string } | undefined {
  if (request.builtins.includes(name)) {
    return { code: 'builtin-conflict', of: (id) => builtinReason(id, name) };
  }
  if (request.reservedNames.includes(name)) {
    return { code: 'reserved-conflict', of: (id) => reservedReason(id, name) };
  }
  if (entries.length > 1) {
    const providers = [...new Set(entries.map((entry) => entry.pluginId))];
    const reason = conflictReason(providers, name, entries.length);
    return { code: 'plugin-conflict', of: () => reason };
  }
  return undefined;
}

/**
 * 给定内置命令名单、其它能力保留名与各插件的贡献，算出**最终生效的命令表**与
 * **每一条被拒的理由**。
 *
 * 三条裁决（design §3，不由本文件改动）：
 *
 *  1. **内置命令不可被覆盖**——`/help`、`/exit` 被顶掉是一个用户自己救不回来的状态；
 *  2. **两个插件撞名，两个都不装**——挑一个装等于让"哪个生效"取决于目录枚举顺序，
 *     换一台机器就变，且不会有任何一处报错；
 *  3. **与保留名撞名，命令不装**——已经占用该名称的能力优先。
 *
 * 名字**区分大小写**：分派那一头是逐字比较的（`resolveInput`），这里放宽会造出
 * 一批"报了冲突却谁也拦不住"的假冲突。
 *
 * 生效表按贡献顺序排列，被拒表按被发现的顺序排列——两张表的**内容**都与插件的先后
 * 无关（那正是第 2 条要买的东西），只有排列顺序跟着输入走。
 */
export function resolvePluginCommands(request: PluginCommandRequest): PluginCommandResolution {
  const rejected: RejectedPluginCommand[] = [];
  const byName = collect(request.sources, rejected);
  const commands: ResolvedPluginCommand[] = [];
  for (const [name, entries] of byName) {
    const verdict = reasonFor(name, entries, request);
    if (verdict === undefined) {
      const only = entries[0];
      if (only !== undefined) {
        commands.push(Object.freeze({ pluginId: only.pluginId, ...only.command }));
      }
      continue;
    }
    for (const entry of entries) {
      rejected.push({
        pluginId: entry.pluginId,
        name,
        code: verdict.code,
        reason: verdict.of(entry.pluginId),
      });
    }
  }
  return Object.freeze({ commands: Object.freeze(commands), rejected: Object.freeze(rejected) });
}

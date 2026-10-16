/**
 * 专家的**实例化**：`ExpertConfig`（声明）→ `ResolvedExpert`（事实）。
 *
 * 三件事在这里一次性定死，之后的每个使用点都不必再解释一遍：
 *
 *  1. **工具面是白名单**。专家没列出来的工具，无论工具池里有什么，都拿不到。
 *     黑名单制下，新增一个工具会被所有旧专家悄悄捡到，而没有任何地方会报错——
 *     "不含写入类工具的调研专家"这条承诺就是这样失效的。
 *  2. **缺省只有这一处**。`mode` 缺 `read-only`、`tier` 缺 `balanced`，
 *     写在两个地方就必然有一天填成不同的值，且两处都"看起来对"。
 *  3. **未知的东西一律报错，绝不退化**。未知专家名、未注册的工具名、坏掉的配置，
 *     全部落到带 code 的 `ExpertError` 上。一个"解析失败就给默认专家"的兜底分支，
 *     等于让一次手滑把只读子代理变成全权限子代理。
 */
import type { PathResolver } from '../scope/paths.js';
import type { SessionId } from '../session/types.js';
import { resolveSandboxPolicy, type ResolvedSandboxPolicy } from '../exec/index.js';
import type { SandboxMode } from '../exec/index.js';

import { COMMAND_TOOL_NAMES, isCommandTool } from '../tools/types.js';

import { parseExpertConfig } from './parse.js';
import {
  ExpertError,
  type ExpertConfig,
  type ExpertName,
  type ExpertSource,
  type ModelTier,
  type ResolvedExpert,
} from './types.js';

/**
 * 缺省的文件效果模式。**子代理默认更严的边界**（spec）：要写入必须在配置里
 * 显式声明，且实例化时仍要走审批。这个常量是整个模块**唯一**的缺省来源。
 */
export const DEFAULT_EXPERT_MODE: SandboxMode = 'read-only';

/**
 * 缺省的模型档位。取中档而不是最强档：专家清单里绝大多数是"查一件事、报一个结论"，
 * 默认最强档等于让每一次未声明档位的手滑都变成一笔账单。
 */
export const DEFAULT_EXPERT_TIER: ModelTier = 'balanced';

export interface ResolveExpertOptions {
  readonly name: ExpertName;
  readonly source: ExpertSource;
  /**
   * 本次装配里**真正注册了**的工具名全集。
   *
   * **必填**。做成可选、缺省即跳过校验，等于把"专家引用了一个不存在的工具"
   * 变成一件没人知道的事：那个工具只是不出现在工具表里，模型对着一份比它以为的
   * 更窄的能力面反复试错，而配置里那行错字永远不会被发现。
   */
  readonly knownToolNames: readonly string[];
}

/**
 * 按名字取一个专家并实例化。
 *
 * 名字不存在时抛 `expert-not-found` 并**带上可选项**——模型拼错名字时，
 * 那是它唯一能自救的信息；只说"没有这个专家"等于让它继续猜。
 */
export async function resolveExpert(options: ResolveExpertOptions): Promise<ResolvedExpert> {
  const text = await options.source.load(options.name);
  if (text === null) {
    const available = await options.source.list();
    throw new ExpertError(
      'expert-not-found',
      `没有名为 ${options.name} 的专家；可选：${available.length === 0 ? '（一个都没有登记）' : available.join(' / ')}。`,
      { available },
    );
  }
  return resolveExpertConfig(parseExpertConfig(text, options.name), options.knownToolNames);
}

/**
 * 把一份已解析的配置变成事实。**纯函数**：不读盘、不看全局，因此"这个专家到底
 * 能不能写文件"这个问题在任何地方都只有一个答案。
 */
/**
 * 把专家声明的工具名对到**本次装配真正注册的那个**。
 *
 * 只对命令工具这一件事：它在 Windows 上叫 `PowerShell`、别处叫 `Bash`
 * （`topos-windows-runnable` D-W1），而**专家配置是可移植数据**——用户自己写
 * `<ws>/experts/*.json`，同一个工作区还会跨机器同步。让配置里的名字跟着平台走，
 * 等于要求用户为每个平台各写一份，而两份必然漂移。
 *
 * 三条分支，各有各的理由：
 *
 *  - 声明的名字就在注册表里 → 原样返回。
 *  - 声明的是命令工具的**另一种拼法** → 换成注册的那个。这不是"猜"，两个名字是
 *    同一件能力的两种拼法，`COMMAND_TOOL_NAMES` 就是那份词汇表。
 *  - 声明的是命令工具，但本次装配**一个命令工具都没有** → 丢掉（返回 `undefined`）。
 *    那是沙箱不可用时的降级形态（D-W5）：父代理自己也没有这个工具，此时报
 *    「声明了未注册的工具」会把一次有意的降级变成一次硬失败，而屏幕上那句话
 *    还指着一个与真实原因无关的东西。**这是本函数唯一一处静默丢弃**，
 *    且它丢的不是"被改名的工具"，是"这台机器整体没有的能力"。
 */
function registeredNameOf(declared: string, known: ReadonlySet<string>): string | undefined {
  if (known.has(declared)) {
    return declared;
  }
  if (!isCommandTool(declared)) {
    return undefined;
  }
  return COMMAND_TOOL_NAMES.find((name) => known.has(name));
}

function prefixOf(declared: string): string | undefined {
  const firstStar = declared.indexOf('*');
  return firstStar > 0 && firstStar === declared.length - 1 ? declared.slice(0, -1) : undefined;
}

function registeredNamesOf(declared: string, known: ReadonlySet<string>): readonly string[] {
  const prefix = prefixOf(declared);
  if (prefix !== undefined) {
    return [...known]
      .filter((name) => name.startsWith(prefix))
      .sort((left, right) => left.localeCompare(right));
  }
  const exact = registeredNameOf(declared, known);
  return exact === undefined ? [] : [exact];
}

function expandToolNames(
  declared: readonly string[],
  known: ReadonlySet<string>,
): readonly string[] {
  return [...new Set(declared.flatMap((tool) => registeredNamesOf(tool, known)))];
}

/**
 * 把一份已解析的配置变成事实。
 *
 * **两栏工具的处置不同，这是本函数最要紧的一条**：`tools` 里认不出的名字抛错，
 * `optionalTools` 里认不出的名字丢掉。分界的理由写在 `types.ts` 的
 * `optionalTools` 上——知道"这个名字是插件带来的、还是打错了"的人是写配置的那个，
 * 不是 core。
 */
export function resolveExpertConfig(
  config: ExpertConfig,
  knownToolNames: readonly string[],
): ResolvedExpert {
  const known = new Set(knownToolNames);
  // 命令工具那一支即便没对上也不算未知——它要么换个拼法，要么本机整体没有。
  const unknown = config.tools.filter(
    (tool) => registeredNamesOf(tool, known).length === 0 && !isCommandTool(tool),
  );
  if (unknown.length > 0) {
    // 不静默丢掉：一个被改名的工具会让专家悄悄少一半能力，而配置看起来完好无损。
    throw new ExpertError(
      'expert-unknown-capability',
      `专家 ${config.name} 声明了未注册的工具：${unknown.join(' / ')}；本次装配可用：${
        knownToolNames.length === 0 ? '（一个都没有）' : [...knownToolNames].join(' / ')
      }。`,
    );
  }

  return Object.freeze({
    description: config.description,
    mode: config.mode ?? DEFAULT_EXPERT_MODE,
    name: config.name,
    tier: config.tier ?? DEFAULT_EXPERT_TIER,
    // **落进事实的是注册名**，不是配置里那个拼法：下游 `selectTools` 按名字从
    // 工具池里挑，拿配置里的名字去挑会在 Windows 上一个都挑不到。
    // 去重：两种拼法同时写在白名单里时（脚手架模板一度就是这样），映射之后会是
    // 同一个名字两遍，而 `selectTools` 按名字挑，模型的工具表里就会出现两条同名工具。
    // 可选那一栏**排在硬要求之后**：顺序是呈现给模型的顺序，而"没有它也能干活"
    // 的东西排在后面与它的分量一致。同一次映射、同一次去重，因此两栏走的是
    // 逐字相同的一条路——差别只在上面那道未知检查放不放行。
    toolNames: Object.freeze(
      expandToolNames([...config.tools, ...(config.optionalTools ?? [])], known),
    ),
  });
}

/**
 * 按专家的白名单从工具池里挑出它这一次能用的工具。
 *
 * 泛型而不是绑死 `Tool`：本模块对工具面**只认名字**，认得更多就会变成第二个
 * 工具注册表。工具池里没有的名字这里不报错——那件事在 `resolveExpertConfig`
 * 已经查过了；同一个判定做两遍，两遍迟早对不上。
 */
export function instantiateExpertTools<T extends WhitelistAddressable>(
  /*
   * **只收白名单这一个字段**，不收整份 `ResolvedExpert`：本模块对工具面只认名字
   * （见上），而收得更宽会逼着调用方为了裁一次工具去伪造一份完整的专家——
   * 组合根那一处正是这样（它手里只有白名单）。
   */
  expert: Pick<ResolvedExpert, 'toolNames'>,
  available: readonly T[],
): readonly T[] {
  const byName = new Map(available.map((tool) => [tool.name, tool] as const));
  const byAlias = new Map<string, T>();
  // 别名不得遮住一件真实存在的工具：两者撞名时真名那件赢。
  for (const tool of available) {
    for (const alias of tool.whitelistAliases ?? []) {
      if (!byName.has(alias) && !byAlias.has(alias)) {
        byAlias.set(alias, tool);
      }
    }
  }
  // 顺序取自**专家的声明**而不是工具池：那是呈现给模型的顺序，由配置的人决定。
  // 多条别名点到同一件工具时只出现一次，位置取第一次点到的那条。
  // 每件工具记下它是被真名点到（`whole`）还是只被哪几个别名点到。
  const hits = new Map<T, string[] | 'whole'>();
  for (const name of expert.toolNames) {
    const whole = byName.get(name);
    if (whole !== undefined) {
      hits.set(whole, 'whole');
      continue;
    }
    const tool = byAlias.get(name);
    const hit = tool === undefined ? undefined : hits.get(tool);
    if (tool !== undefined && hit !== 'whole' && !hit?.includes(name)) {
      hits.set(tool, [...(hit ?? []), name]);
    }
  }
  return Object.freeze([...hits].map(([tool, hit]) => narrowedTool(tool, hit)));
}

/**
 * 只被一部分别名点到、且工具会收窄时，交出收窄后的那一件；其余情形交出原件。
 * 不会收窄的工具点到一个别名即放行整件——那是它自己声明的形状。
 */
function narrowedTool<T extends WhitelistAddressable>(
  tool: T,
  hit: readonly string[] | 'whole',
): T {
  if (hit === 'whole' || tool.narrowTo === undefined) {
    return tool;
  }
  const aliases = tool.whitelistAliases ?? [];
  if (aliases.every((alias) => hit.includes(alias))) {
    return tool;
  }
  // `narrowTo` 的契约是「返回同一种工具」；泛型这里只认得出最小形状，故收回到 T。
  return tool.narrowTo(hit) as T;
}

/** 白名单能点到的最小形状：真名，加上可选的一组别名。 */
export interface WhitelistAddressable {
  readonly name: string;
  readonly whitelistAliases?: readonly string[] | undefined;
  /** 只点到一部分别名时的收窄口子，契约见 `Tool.narrowTo`。 */
  narrowTo?(aliases: readonly string[]): WhitelistAddressable;
}

/**
 * 一张工具表上**白名单能点到的全部名字**：真名加各工具声明的别名，去重、保序。
 *
 * 校验专家白名单（`resolveExpertConfig` 的 `knownToolNames`）要用这一份，不能只用
 * `tools.map((tool) => tool.name)`：后者认不出别名，一个只写了别名的专家会被判成
 * 「声明了未注册的工具」，而它点的能力明明在表上。
 */
export function whitelistToolNamesOf(tools: readonly WhitelistAddressable[]): readonly string[] {
  return Object.freeze([
    ...new Set(tools.flatMap((tool) => [tool.name, ...(tool.whitelistAliases ?? [])])),
  ]);
}

export interface ExpertSandboxPolicyOptions {
  /** 工作区根，可以含软链与 `..`——正因如此才要经 `resolveSandboxPolicy` 解析。 */
  readonly workspaceRoot: string;
  readonly resolver: PathResolver;
  readonly base?: string | undefined;
  /**
   * 用户**本次显式批准**的模式。这是覆盖专家声明的**唯一**通道（spec：提权须经审批）。
   *
   * 会话模式刻意**没有**接进来：把它接进来，一个只读的调研专家在一个可写会话里
   * 会自动变成可写的——而"子代理默认更严的边界"这条承诺正是为了防这件事。
   * 专家的声明相对环境是收紧的一侧，只有一次显式批准能把它放开。
   */
  readonly approvedMode?: SandboxMode | undefined;
  /** 只用于遥测归因，不参与策略生成。 */
  readonly sessionId?: SessionId | undefined;
}

/**
 * 把专家的模式变成**真的策略对象**——不是"打算只读"，是一份能原样交给沙箱接缝、
 * 路径已按"先 realpath 再词法规范化"解析过的 `SandboxExecutionPolicy`。
 *
 * 解析一行都不在这里重写，直接复用 `src/exec/policy.ts`：一套边界判定只该有一份实现。
 */
export function resolveExpertSandboxPolicy(
  expert: ResolvedExpert,
  options: ExpertSandboxPolicyOptions,
): ResolvedSandboxPolicy {
  return resolveSandboxPolicy({
    // 专家的模式落在**部署缺省**这一档：批准仍能覆盖它，会话模式则没有机会。
    deploymentMode: expert.mode,
    resolver: options.resolver,
    workspaceRoot: options.workspaceRoot,
    ...(options.approvedMode === undefined ? {} : { approvedMode: options.approvedMode }),
    ...(options.base === undefined ? {} : { base: options.base }),
    ...(options.sessionId === undefined ? {} : { sessionId: options.sessionId }),
  });
}

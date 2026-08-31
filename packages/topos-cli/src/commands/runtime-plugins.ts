/**
 * **内核级插件的引导**：这台机器上装着的第三方包，怎么进到本进程里来。
 *
 * 与 `runtime-plugin-wiring.ts` 是两件事，别混：那边讲的是**随包发布的十一个能力块**
 * 怎么接到 `AgentConfig` 上（它们与 core 同仓、同版本、无需任何人点头），
 * 这边讲的是**外部包**怎么被信任、被加载、被留痕。前者的失败形态是"少一件工具"，
 * 后者的失败形态是"一个没人看过的包拿到了与 core 同等的权限"。
 *
 * 分家因此不只是行数问题：授信那道闸要能被单独读懂、被单独守住。
 */
import {
  activateKernelPluginDefinitions,
  bootKernelPlugins,
  createKernelPluginRegistry,
  createKernelPluginScopeManager,
  pluginPromptFlag,
} from '@topos/core';
import type {
  KernelPluginExpertContribution,
  KernelPluginManifest,
  KernelPluginRegistrar,
  PluginScopeManager,
  PluginTrustPrompt,
  ProcessContext,
  PromptDirectory,
  ToolExtension,
} from '@topos/core';
import { BUILTIN_PLUGIN_MODULES } from '@topos/builtin-plugins';

import { CORE_COMMAND_NAMES } from './plugin-cli.js';
import { enabledPluginCapabilities } from './plugin-capabilities.js';
import type { EnvTable } from './config.js';
import { createTerminalPluginTrust, pluginNoticeLine } from './plugin-trust.js';

export interface KernelPluginBootDeps {
  /** CLI 使用本次环境开关，不读取桌面宿主私有的持久能力偏好。 */
  readonly env?: EnvTable | undefined;
  /**
   * 当场确认的通道。**不给就一个都不加载**（拒绝是默认）。
   *
   * 它不是 agent 的 `ask`：加载发生在运行的应答通道存在之前，而且这道闸防的
   * 正是模型自己。命令行的那一份见 `plugin-trust.ts`。
   */
  readonly confirm?: PluginTrustPrompt | undefined;
  /** 逐条留痕的去处。缺省写标准错误——**加载成功的那条也要出现**。 */
  readonly onNotice?: ((line: string) => void) | undefined;
  /**
   * 标准输入是不是终端。缺省取 `process.stdin.isTTY`。
   *
   * 它决定的是"有没有人可问"：管道对面按不了 y，那里就一条确认通道都不该有。
   */
  readonly isTty?: boolean | undefined;
}

/**
 * 一个进程装起来的插件**贡献了什么**。
 *
 * 两样分开列而不是一个"随便什么都行"的口袋：装配那一侧要把它们分别接到两个完全
 * 不同的键上，而漏接一样的现象是**不响**——插件页上它好好的，模型手上没有。
 */
export interface CliKernelPluginContributions {
  dispose(): Promise<void>;
  readonly scopes: PluginScopeManager;
  readonly capabilities: KernelPluginRegistrar['capabilities'];
  readonly controlMethods: KernelPluginRegistrar['controlMethods'];
  readonly diagnostics: KernelPluginRegistrar['diagnostics'];
  readonly eventPresentations: KernelPluginRegistrar['eventPresentations'];
  readonly tools: readonly ToolExtension[];
  readonly experts: readonly KernelPluginExpertContribution[];
  /**
   * 这一轮收到的斜杠命令贡献，**记在贡献者名下**，未经撞名裁决的原始清单。
   *
   * 撞名（与内置命令、与已装技能、跨插件三种）不在这里判——那是
   * `composeSlashCommands`（经 core 的 `resolvePluginCommands`）的事，且它还要知道
   * "这台机器装了哪些技能"，那件事只有工作区打开之后才答得出来。这里只管
   * "这一轮谁贡献了什么"，与 `experts` 同一条理由：做成进程级全局表就等于
   * "这次运行装了哪些命令"从装配里答不出来。
   */
  readonly commands: KernelPluginRegistrar['commands'];
  /**
   * 每个真的装上了的插件一个**提示词标志**，并进 `promptContext.flags`。
   *
   * **必须与下面那份目录同进同出**：目录进了而标志没声明，`assemblePrompt` 对
   * `when: plugin.<id>` 抛 `UNKNOWN_FLAG`，整份系统提示词当场装不出来——一个第三方
   * 目录就能把整次运行打死。所以两样在同一处算出来（`promptContributionsOf`），
   * 而不是让调用方分别去凑。
   */
  readonly promptFlags: Readonly<Record<string, boolean>>;
  /**
   * 这一轮插件贡献的**提示词目录**，`origin` 已在注册面那一层被改写成贡献者。
   *
   * 标识撞车的那些包一个目录都不在里面（见 `promptContributionsOf`）。
   */
  readonly promptDirectories: readonly PromptDirectory[];
  /** 按运行求值的官方/外部插件上下文补丁。 */
  readonly runtimeContexts: KernelPluginRegistrar['runtimeContexts'];
}

/**
 * 撞车时说给用户听的那一句。三段式：发生了什么、为什么、下一步。
 *
 * **下一步只指真实存在的动作**（停用其中一个包）：这一句会写进标准错误，而它最终
 * 要能原样念给用户听。不指界面位置——命令行没有页面。
 */
function promptConflictReason(pluginIds: readonly string[], flag: string): string {
  const said = pluginIds.map((id) => `「${id}」`).join('、');
  return (
    `插件${said}提供的提示词未启用：它们的标识规范化之后完全相同（${flag}），` +
    '系统无法区分应当应用哪一份。请停用其中一个插件，另一个插件提供的提示词即可生效。'
  );
}

/**
 * 被降级的那条事件长什么样。**排障要看的是它**——光有类型名定位不到是哪一条。
 *
 * 序列化失败时不抛：这条留痕本身是降级路径上的话，为了印一行诊断把一次运行打死，
 * 代价与它要说的事完全不成比例。
 */
function eventText(event: unknown): string {
  try {
    return JSON.stringify(event) ?? String(event);
  } catch {
    return '（该事件无法序列化）';
  }
}

/**
 * 某个插件的投影器凭空拼接、于是这一条被踢出模型可见历史时，说给用户听的那一句。
 *
 * 三段式：发生了什么、为什么、下一步。**三样排障材料一样都不许少**——投影键
 * （是哪一类事件）、凭空拼出来的那些字符串（是哪一段正文）、以及事件原文
 * （是哪一条）。少任何一样，用户看到的现象都只是"这个插件的记录时有时无"。
 *
 * **不点名是哪个插件**：守卫报上来的 `key` 是插件注册的事件类型，通知里没有包名，
 * 而本函数不该去猜。用户手上有对得上的东西——授信卡片上"模型可见事件"那一档念过
 * 这个类型名，`plugins/<id>/package.json` 的清单里也写着它。
 *
 * **措辞与桌面宿主那一侧同源**（`topos-host/src/kernel-plugins.ts` 的同一个出口）：
 * 同一道守卫，两个宿主对用户说两种话没有道理。前缀按各自宿主（`[topos]` /
 * `[topos-host]`），留痕码一律 `PLUGIN_PROJECTION_FABRICATED`，与
 * `PLUGIN_PROMPT_CONFLICT` 同一形态。
 */
function fabricatedReason(key: string, event: unknown, fabricated: readonly string[]): string {
  return (
    `插件提供的一条「${key}」事件未进入模型可见历史：它的展示文本里有事件本身没有记录的内容` +
    `（${fabricated.join('、')}），这些文字无法从会话日志重建，因此本次展示已被丢弃。` +
    '其余记录不受影响。请停用声明了该事件类型的插件，' +
    `或联系该插件的提供方修正它的展示实现。该事件的原始内容：${eventText(event)}`
  );
}

/** 一个插件的贡献，记在贡献者名下——`registrar.promptDirectories` 的形状。 */
interface PromptContribution {
  readonly pluginId: string;
  readonly directory: PromptDirectory;
}

/**
 * 标志与目录，**一处算出来**。
 *
 * ## 撞车的裁决：两边都不装，并说清是哪两个
 *
 * `acme-thing` 与 `acme_thing` 净化后是同一个标志。挑一个装等于让"谁生效"取决于
 * 目录枚举顺序——换台机器就变，且没有任何一处报错。
 *
 * **这条判定必须在组合根做**：撞车要跨插件才判得出来，而只有这里知道这一轮到底装了
 * 哪些插件。注册面一次只看得到一个包。
 *
 * ## 撞车方的标志声明为假，而不是干脆不声明
 *
 * `when` 引用未声明的标志是 fail-closed 的（`UNKNOWN_FLAG` 让整份系统提示词装不出来）。
 * 把一次罕见的命名撞车升级成"这台机器一轮都跑不起来"，代价与它要防的东西完全不成
 * 比例——而目录已经被摘掉了，那个标志此后根本没有引用者。
 */
function promptContributionsOf(
  loaded: readonly string[],
  contributions: readonly PromptContribution[],
  say: (line: string) => void,
): {
  readonly promptFlags: Readonly<Record<string, boolean>>;
  readonly promptDirectories: readonly PromptDirectory[];
} {
  const byFlag = new Map<string, string[]>();
  for (const pluginId of loaded) {
    const flag = pluginPromptFlag(pluginId);
    byFlag.set(flag, [...(byFlag.get(flag) ?? []), pluginId]);
  }
  const promptFlags: Record<string, boolean> = {};
  const clashed = new Set<string>();
  for (const [flag, pluginIds] of byFlag) {
    const conflicted = pluginIds.length > 1;
    promptFlags[flag] = !conflicted;
    if (!conflicted) {
      continue;
    }
    for (const pluginId of pluginIds) {
      clashed.add(pluginId);
      // **每个撞车方各一条**：留痕按包挂，一条合并的话只挂得住其中一个。
      say(`[topos] PLUGIN_PROMPT_CONFLICT ${pluginId}：${promptConflictReason(pluginIds, flag)}`);
    }
  }
  return {
    promptFlags: Object.freeze(promptFlags),
    promptDirectories: Object.freeze(
      contributions.filter((one) => !clashed.has(one.pluginId)).map((one) => one.directory),
    ),
  };
}

function promptDefaults(
  manifests: readonly KernelPluginManifest[],
): Readonly<Record<string, boolean>> {
  return Object.fromEntries(
    manifests.flatMap((manifest) =>
      manifest.registers.prompts.flatMap((prompt) =>
        prompt.when === undefined ? [] : [[prompt.when.replace(/^!/, ''), false]],
      ),
    ),
  );
}

/**
 * 把这台机器上装着的**内核级插件**装进本进程，交出它们贡献的工具与专家。
 *
 * ## 为什么是"按进程一次"
 *
 * `import()` 的模块表按 URL 缓存，而 `activate` 里那些注册（模型可见事件、拦截器）
 * 大多**重名即抛**。调第二次的现象是所有插件集体 `PLUGIN_LOAD_FAILED`，
 * 而它们其实都好好的。因此调用点只有两处：一次性运行的接入点与持续会话的开场，
 * 两者在一个进程里只会走到一个。
 *
 * ## 为什么在开进程之后、造 agent 之前
 *
 * 插件注册的工具与提示词段要先在，模型才看得见；而账本落在 `AGENT_HOME` 里，
 * 得先有一个解析好的数据根。这两句话把它夹在了这个位置上。
 *
 * **一个插件炸了不牵连别人，也不拦着宿主起来**：与 `plugin-tools.ts` 的 fail-closed
 * 不冲突——"能不能信任它"上不确定即拒绝（那一道在 core 的授信闸里），
 * "它自己坏没坏"不该让整台机器起不来。
 */
export async function bootCliKernelPlugins(
  runtime: ProcessContext,
  deps: KernelPluginBootDeps = {},
): Promise<CliKernelPluginContributions> {
  /*
   * **确认通道只有一条真的**：注入了就用注入的（测试与嵌入方），没注入就看标准
   * 输入是不是终端。不是终端时**一条都不给**——管道对面按不了 y，而"不确定时
   * 按拒绝办"在这里不是保守，是唯一正确的默认。
   */
  const terminal =
    deps.confirm === undefined && (deps.isTty ?? process.stdin.isTTY === true)
      ? createTerminalPluginTrust({ input: process.stdin, output: process.stderr })
      : undefined;
  const confirm = deps.confirm ?? terminal?.confirm;
  const say = deps.onNotice ?? ((line: string): void => void process.stderr.write(`${line}\n`));
  /*
   * **报警出口要在造注册面的时候就接上**，不是事后补一句。
   *
   * `createKernelPluginRegistry()` 不给 `onFabricated` 的话，守卫照样把凭空拼接的
   * 那条投影踢掉——降级是对的——但没有任何一处说得出来。用户看到的现象是
   * "这个插件装着，可它那类事件在会话回放里时有时无"，而排障要的三样材料
   * （投影键、事件原文、被拼出来的那几段字）当场全被扔了。
   */
  const registry = createKernelPluginRegistry({
    reservedCliCommands: CORE_COMMAND_NAMES,
    onFabricated: (notice) =>
      say(
        `[topos] PLUGIN_PROJECTION_FABRICATED ${notice.key}：${fabricatedReason(notice.key, notice.event, notice.fabricated)}`,
      ),
  });
  const builtinOwners = await activateKernelPluginDefinitions(registry, BUILTIN_PLUGIN_MODULES, {
    provenance: 'builtin',
    onFailure: ({ pluginId, error }) =>
      say(`插件 ${pluginId} 未能加载：${error instanceof Error ? error.message : String(error)}`),
  });
  let loaded: readonly string[] = [];
  const manifests = BUILTIN_PLUGIN_MODULES.filter((definition) =>
    registry.hasPlugin(definition.manifest.id),
  ).map((definition) => definition.manifest);
  try {
    const result = await bootKernelPlugins({
      layout: runtime.layout,
      registry,
      alreadyLoaded: new Set(builtinOwners),
      // **按包绑一份注册面**：收下来的专家要记在贡献者名下，撞车时才说得出该删哪个。
      registryFor: (pluginId) => registry.forPlugin(pluginId),
      ...(confirm === undefined ? {} : { confirm }),
      onNotice: (notice) => say(pluginNoticeLine(notice)),
    });
    /*
     * **真的装起来了的那些**，不是盘上有的那些。标志按它算：没批过的包不该在
     * `promptContext.flags` 里留下任何痕迹——留了就等于告诉模型"这块能力在"，
     * 而它的正文一个字都没进来。
     */
    loaded = result.outcomes.filter((outcome) => outcome.loaded).map((outcome) => outcome.id);
    manifests.push(
      ...result.packages
        .filter((one) => loaded.includes(one.manifest.id))
        .map((one) => one.manifest),
    );
  } finally {
    // 问完就把标准输入还回去：挂着 readline 不放，后面那个常驻输入框收不到按键。
    terminal?.close();
  }
  const scopes = createKernelPluginScopeManager(registry, {
    onFailure: async ({ pluginId, error }) => {
      const pending = new Set([pluginId]);
      const unavailable = new Set<string>();
      const capabilities = registry.capabilities;
      for (const owner of pending) {
        scopes.affectedOwners(owner).forEach((dependent) => pending.add(dependent));
        for (const entry of capabilities.filter((one) => one.pluginId === owner)) {
          unavailable.add(entry.contribution.id);
        }
        for (const entry of capabilities) {
          if (entry.contribution.requires.some((id) => unavailable.has(id))) {
            pending.add(entry.pluginId);
          }
        }
      }
      for (const owner of pending) {
        registry.disposePlugin(owner);
        say(`[topos] PLUGIN_SCOPE_FAILED ${owner}: ${String(error)}`);
        try {
          await scopes.revokePlugin(owner);
        } catch (cleanupError) {
          say(`[topos] PLUGIN_SCOPE_CLEANUP_FAILED ${owner}: ${String(cleanupError)}`);
        }
      }
    },
  });
  return contributionView({
    registry,
    scopes,
    loaded,
    manifests,
    env: deps.env ?? process.env,
    say,
  });
}

interface ContributionViewOptions {
  readonly registry: KernelPluginRegistrar;
  readonly scopes: PluginScopeManager;
  readonly loaded: readonly string[];
  readonly manifests: readonly KernelPluginManifest[];
  readonly env: EnvTable;
  readonly say: (line: string) => void;
}

/** 所有直接运行贡献共用owner判据；管理面和历史投影不因能力关闭而删除。 */
function contributionView({
  registry,
  scopes,
  loaded,
  manifests,
  env,
  say,
}: ContributionViewOptions): CliKernelPluginContributions {
  const ownerEnabled = (pluginId: string): boolean => {
    const enabled = enabledPluginCapabilities(registry.capabilities, env);
    return registry.capabilities
      .filter((one) => one.pluginId === pluginId)
      .every((one) => enabled.has(one.contribution.id));
  };
  /*
   * **随仓预制的那批专家包不在这里收**，尽管它们也贡献专家。
   *
   * 本函数的返回值回答的是「插件贡献了什么」，而那句话有一条用例逐字钉着（没人点头
   * 时它必须**整个是空的**——"只查一样的话，另一条路可以绕开这道闸而没人发现"）。
   * 把一批与授信无关的东西混进同一个数组，等于让那条门禁再也断不出真假。
   * 预制的那批在 `expertSuiteOf` 里叠进来（那里才是"这一次面对哪批专家"的答案）。
   */
  return {
    /*
     * 收集面上每件工具都记着**是谁给的**（`KernelPluginToolContribution`），而命令行
     * 这一侧用不上那个名字：它是一次性的进程，没有"停用某个插件"这条路（桌面端才有，
     * 见 `topos-host` 的 `revokeKernelPlugin`）。因此在这里就把归属摘掉，
     * 对外仍然是一张干净的工具表。
     */
    scopes,
    get capabilities() {
      return registry.capabilities;
    },
    async dispose() {
      try {
        await scopes.dispose();
      } finally {
        registry.dispose();
      }
    },
    get tools() {
      return registry.toolExtensions
        .filter((one) => ownerEnabled(one.pluginId))
        .map((one) => one.extension);
    },
    get experts() {
      return registry.expertSources.filter((one) => ownerEnabled(one.pluginId));
    },
    get controlMethods() {
      return registry.controlMethods;
    },
    get diagnostics() {
      return registry.diagnostics;
    },
    get eventPresentations() {
      return registry.eventPresentations;
    },
    get commands() {
      return registry.commands.filter((one) => ownerEnabled(one.pluginId));
    },
    get runtimeContexts() {
      return registry.runtimeContexts.filter((one) => ownerEnabled(one.pluginId));
    },
    /*
     * **标志与目录一起算**（同进同出，理由在 `CliKernelPluginContributions` 上）。
     * `registrar.promptDirectories` 里的 `origin` 已经在注册面那一层被改写成贡献者，
     * 这里一个字节都不动它——改写是那一层的裁决，在这里再判一次必然漂移。
     */
    get promptDirectories() {
      return promptContributionsOf(
        loaded,
        registry.promptDirectories.filter((one) => ownerEnabled(one.pluginId)),
        say,
      ).promptDirectories;
    },
    get promptFlags() {
      const flags = promptContributionsOf(loaded, [], () => undefined).promptFlags;
      return {
        ...promptDefaults(manifests),
        ...Object.fromEntries(
          Object.entries(flags).map(([flag, enabled]) => [
            flag,
            enabled &&
              loaded.some(
                (id) => pluginPromptFlag(id) === flag && registry.hasPlugin(id) && ownerEnabled(id),
              ),
          ]),
        ),
      };
    },
  };
}

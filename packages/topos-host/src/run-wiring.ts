/**
 * 桌面宿主这一侧的**能力块装配**：这一轮开了哪几块、每一块拿什么配置、
 * 提示词标志与变量怎么并。
 *
 * ## 为什么它从 `run-driver.ts` 里分出来
 *
 * 那个文件管的是"跑一轮"（起运行、接传输层、发帧、收场），这一块管的是"这一轮带着
 * 哪些能力"。六个能力块外置之后，后者的入参与出口自成一套，而 `run-driver.ts` 也
 * 顶到了 500 行上限——两条理由指向同一刀。
 *
 * ## 一条纪律，它是本文件存在的核心
 *
 * `AgentConfig` 是靠若干次 `...` 展开拼起来的：**同一个键写两处，后写的把前一处整个
 * 盖掉，而没有任何一处会报错**。本宿主为 `extraTools` 栽过一次（两个互斥分支各写一个，
 * 一类工具悄悄消失）。于是规矩是——`toolExtensions` / `agentExtensions` / `extensions` /
 * `promptContext` 的基础片段各只由一个函数产出。最后由 `withPreferenceWiring`
 * 显式合并冻结的用户默认与工具筛选，不覆盖已有变量或终结器。
 */
import { withPreferenceWiring } from './preference-run-wiring.js';
import {
  expertsWithPlugins,
  type AgentConfig,
  type AgentDefinition,
  type ExpertSource,
  type InputResponder,
  type LoadedExpertPackage,
  type RunContext,
  type WorkspaceContext,
} from '@topos/core';
import { ensureRunWritableRoots, type WritableRootsByMode } from '@topos/core/deploy';
import {
  createAuxiliaryModelBindingAccess,
  createPluginModelBindingAccess,
  createPluginModelBindingStatus,
  PLUGIN_CATALOG_CHANGE_CONFIG_KEY,
  PLUGIN_EXTENSION_SLOTS_CONFIG_KEY,
  PLUGIN_MODEL_BINDING_STATUS_CONFIG_KEY,
  type AuxiliaryModelBindingAccess,
  type PluginModelBindingAccess,
  type PluginModelBindingStatus,
} from '@topos/plugin-node-api';
import { catalogPluginPromptsOf } from './catalog-plugin-prompts.js';
import { PLUGIN_INTERNAL_TERMS_VAR, assertPluginVarsDoNotShadowPlatform } from './prompts.js';

import {
  declaredInternalsOfSnapshot,
  resolveDeferredToolGroups,
  capturePluginContributionGenerationSnapshot,
  createPluginExtensionSlotAccess,
  materializeAgentContributions,
  materializePluginModelBindingSlots,
  materializePluginRunContributions,
  materializePluginRunPlatformNeeds,
  type PluginContributionGenerationSnapshot,
  type PluginContributionRegistry,
} from '@topos/plugin-runtime';
import { pluginClientAppearanceExtension } from './plugin-client-appearance.js';
import { enabledPluginIdsOf } from './enabled-plugin-set.js';
import { auxiliaryModelTransport } from './auxiliary-model-transport.js';
import { autoCompactEnabled, readDesktopConfig } from './desktop-config.js';
import { readModelDoc } from './model-doc.js';
import { hostExpertPackagesOf, hostPackagedExpertsOf } from './host-expert-packages.js';
import type { ToposHost } from './host.js';
import { runSummonOf, summonFactsOf, type SummonFacts } from './run-wiring-summon.js';
import type { ModelProfile } from './types.js';
import type { WiringInput } from './run-wiring-types.js';

/**
 * 本宿主的缺省轮数预算。
 *
 * 与命令行同一个数、同一条理由：`@topos/core` 的 20 是**库的**保守缺省，
 * 而一步 = 一次模型请求加上它发起的工具调用，二十步跑不完一件真活——
 * 读几个文件、拆几个条目、派一个派生运行再收回结论，二十步就到顶，
 * 随后运行以「达到最大轮数」终止，未完成的工作停在原地。
 *
 * 桌面这边尤其要大：用户看到的是一个卡在半截的回答，而界面上没有任何东西
 * 告诉他"是被预算掐断的"。真正的刹车是失败预算与用户按下的中止。
 */
export const DEFAULT_TURN_BUDGET = 3000;

/**
 * 本宿主的缺省**失败预算**：只计「命令真跑了但失败」那一档。
 *
 * `@topos/core` 的 `DEFAULT_MAX_TOOL_FAILURES` 是 12，那是**库的**保守缺省，
 * 不该动它——理由与轮数那一格逐字相同。但这个宿主只调了轮数没调它，后果是
 * **一次 3000 轮的运行里只允许 12 次执行失败**：相当于要求模型 99.6% 的命令一次就对。
 * 编译报错、测试没过、依赖装一半、路径试错都算在这 12 次里，一件要装依赖、试脚本、
 * 跑质检的真活轻松撞满，而它每一步都在正常地探索。
 *
 * 取 200：与轮数预算的比是 1:15，也就是"平均每十五步允许一次执行失败"——真实的
 * 探索远低于这个密度，而一条每步都失败的死循环会在 200 步内停下，只烧掉轮数预算的
 * 十五分之一。
 *
 * **调大它不等于放任打转，但也别把话说满。** 抬到 200 之后，真正会响的是两样：
 * 过线时给模型的自救提醒（`@topos/core` 的 `session/failure-guidance.ts`，过半与
 * 四分之三各一条）与轮数预算本身。
 *
 * **死路刹车这里帮不上忙**——独立评审点出过这一条：`RUN_FIXED_FAILURE_CODES` 今天
 * 只收 `read-only-mode` 一个码，而那张名单的注释明确把 `command-failed` 列为反例
 * （"一条编译失败的命令改对之后就过了，重复不等于死路"）。所以一个在可写运行里
 * 反复撞 `command-failed` 的模型，那道闸一次都不会响。
 *
 * 退出码分流（命令名写错不计费）同理：它减的是误伤，不是打转。
 */
export const DEFAULT_TOOL_FAILURE_BUDGET = 200;

/**
 * 本宿主的缺省**重试预算**：只计「跑了但没跑完」那一档，今天只有墙钟超时。
 *
 * 与上面那份分开，因为两者刹车的松紧本就不同（`@topos/core` 的 `loop/failure.ts`）：
 * 一条超时的命令第二次可能就过了，而一条编译失败的命令原样再跑必然同样失败。
 *
 * 取 24 而不是跟着 200 走：**这一档计的是墙钟**。命令工具的缺省超时是两分钟，
 * 24 次撞满即约四十八分钟白等——再宽下去，用户看到的就是一次长久无声的运行。
 */
export const DEFAULT_RETRYABLE_FAILURE_BUDGET = 24;

/**
 * 本次运行装哪些可选能力。**与命令行是同一套判断**，逐条同义。
 *
 * `@topos/core` 每块都是显式开关，不拨即整块不装，而不装的后果没有任何现象——
 * 模型的工具表里少一整批东西，它不报错，只会如实回答"我做不到"。桌面客户端
 * 那边看上去一切正常，用户只会觉得这个 agent 很弱。
 *
 * 依赖关系只在这里表达一次：流程要落成条目子树，因此关掉条目就一并关掉流程。
 * 成员组要一份**真的定义**（点名且工作区里读得出来），点名了却找不到就如实抛错——
 * 静默退回单人会话会让用户以为自己在带队，而共享面上一个字都不会有。
 */
/**
 * 三个插件往这次运行里挂的东西：工具贡献 · 配置口袋 · 提示词标志。
 *
 * ## 为什么三样一起在这一个函数里给
 *
 * 它们各自都是 `AgentConfig` 上的**一个键**，而这份配置是靠若干次 `...` 展开拼起来
 * 的——同一个键写两处，后写的把前一处整个盖掉，且**没有任何一处会报错**。
 * 本文件已经为 `extraTools` 栽过一次（两个互斥分支各写一个，一类工具悄悄消失，
 * 见 `extraToolsOf` 的注释）。于是规矩是：**每个键只由一个函数产出**，插件之间的
 * 合并发生在这个函数体内，一眼看得全。各插件本轮的配置与动态标志由统一运行贡献
 * 原子交回，宿主只合并结果，不解释任何 owner 的领域配置。
 *
 * ## 三条纪律，各自的失败形态
 *
 *  1. **工具走 `toolExtensions` 而不是 `extraTools`**：前者在**装配之后**才求值，
 *     因此拿得到这次装配真正在用的那一份插件状态与 `RunContext`。走 `extraTools`
 *     的话插件只能另造一份状态，于是它写下的东西发不出该发的帧。
 *  2. **标志必须与目录贡献同时声明**（值可以是假）：`when` 引用未声明的标志是
 *     **抛错**不是当假——整份系统提示词当场装不出来。
 *  3. **标志条件与工具那一侧逐字同义**：一个"提示词说你有流程、工具表里却没有"
 *     的组合，模型会照着说明去调一个不存在的工具。
 */
/** 这一轮开了哪几块，以及带着谁。**判据只此一处**，三个产出都读它。 */
interface WiringFacts {
  /** 这段对话带着谁（开放召唤引用）；协作物化归提供方自己的运行贡献。 */
  readonly summon: SummonFacts;
  /** 共享 AgentConfig 里只有这一份：owner-bound 槽绑没绑，布尔，不含任何凭据。 */
  readonly modelBindingStatus: PluginModelBindingStatus;
  /** 仅交给 owner-bound 物化器，不进入共享 AgentConfig。 */
  readonly ownerModelBindings: PluginModelBindingAccess;
  /** 按已启用 manifest 槽裁剪，只交给对应 owner 的调用面。 */
  readonly auxiliaryBindings: AuxiliaryModelBindingAccess;
  /** 当前能力裁决允许进入 agent 的插件所有者；不含任何具体插件标识。 */
  readonly enabledPluginIds: ReadonlySet<string>;
  readonly pluginGeneration: PluginContributionGenerationSnapshot;
  /**
   * 这一次装配面对的那批专家：**工作区 > 用户级 > 包自带 > 内核插件**。
   *
   * 前三层是 core 在 `openWorkspaceContext` 里叠好的（`workspace.experts`），插件那一层
   * 由本文件叠在最下面。放在 facts 上是因为成员组与通用插件运行上下文都要消费同一来源；
   * 派生运行自己的来源与提示词数量随后由同一份 run contribution 原子物化。
   *
   * **顺序与撞车的处置在 core 的 `composition/plugin-experts.ts`**，两个组合根共用一份。
   */
  readonly experts: ExpertSource;
  /**
   * **这次按沙箱权限档位交给派生运行的额外可写根**，绝对路径，且目录已经建好。
   *
   * 装配时算一次、两处共用（见 `ensureRunWritableRoots`）：各算各的那天，
   * 成员与派生运行会拿到不同的落点，而不一致没有任何一处会报错。
   */
  readonly derivedWritableRoots: WritableRootsByMode | undefined;
  /**
   * **主运行按沙箱权限档位的额外可写根**，与上面那份同一次物化：只读档 = 落点，
   * 可写档 = 落点 + 平台缺省。选哪一档由 core 在解析出最终模式之后定。
   */
  readonly mainWritableRoots: WritableRootsByMode;
  /** 当前进程已经完成校验的专家包；只作为通用插件运行事实下发。 */
  readonly expertPackages: readonly LoadedExpertPackage[];
  /** 当前会话选中的专家包标识；插件自行决定是否消费。 */
  readonly selectedExpertPackageId?: string | undefined;
  /**
   * **被召唤那一位的正文**（`topos-expert-market` D4 / 第 8 步）。
   *
   * 它进的是 `AgentConfig.expert.definition`，最终由 core 的 `overridesOf` →
   * `personaOverrideOf` → `applySectionOverrides` 把 `persona` 那一节**整个换掉**。
   *
   * 与 `expertDefinitions` 分开不是形式：那一张表答的是「模型派 X 出去时 X 是谁」，
   * 按名字查；这一份答的是「**这一段对话**是谁在说话」，按会话状态查。两条路的供给
   * 方不同——打通派生运行那一轮并没有顺带打通召唤，因为那个会话字段当时只有一种取值。
   *
   * 没召唤时是 `undefined`，那一轮的提示词与这条改动之前逐字相同。
   */
  readonly persona?: AgentDefinition | undefined;
}

/**
 * 这一轮带着谁，以及那个人是不是一个**专家包**。
 *
 * 两问一次答完，因为它们必须看同一份包清单：分两次问的话，「扩展能力跟着谁走」与
 * 「人格换成谁」会各查一遍，而两次之间插进一轮插件重载就能让它们分岔。
 */
async function wiringFactsOf(input: WiringInput): Promise<WiringFacts> {
  /*
   * **这一轮开了哪几个插件，只问一处**（`@topos/plugin-runtime` 的 `resolvePluginEnablement`，
   * 经 `enabled-plugin-set.ts` 读盘上偏好）。
   *
   * 用户偏好每次装配读一次：**这是「下次运行生效」落地的那一行**——本轮的工具表在
   * `createAgent` 那一刻定死，中途改盘上的偏好影响不到已经在跑的这一轮。
   */
  const enabledPluginIds = await enabledPluginIdsOf(input.host);
  /*
   * **专家包贡献的专家叠在这里，一次**。这一行就是「预制专家真能被召唤」的落点：
   * 收集面收下来的东西若不叠进这条链，卡片上照样念它的名字，而模型手上一个都没有。
   */
  const experts = expertsWithPlugins(
    input.workspace.experts,
    await hostPackagedExpertsOf(input.host),
  );
  // 专家包与它们的正文只取一次：两问共用 `host-expert-packages.ts` 里同一个承诺。
  const packages = await hostExpertPackagesOf(input.host);
  /*
   * **召唤闸在每一轮装配都再过一次**（`summon.ts` 的 `resolveSummon`）：先召唤、后去插件页
   * 停用提供方，同一个洞换个时序又开——会话里躺着引用，提供方却不在运行。
   */
  const summon = await summonFactsOf(input, packages);
  /*
   * **模型文档只读一次**：同一轮装配里所有模型绑定共用同一快照。
   * 分开读取会让同一轮装配落在不同快照上。
   */
  const models = await modelResourcesOf(input, enabledPluginIds);
  const pluginGeneration = capturePluginContributionGenerationSnapshot(
    input.host.pluginContributions,
    enabledPluginIds,
  );
  /*
   * **同一次装配算一次**，主运行与所有派生执行共用这一份物化：各算各的那天，不同的运行
   * 会拿到不同的落点，而不一致没有任何一处会报错。
   *
   * **落点只在有理由时才建**：有派生运行 owner，或本轮可能是只读且启用的插件声明了落点
   * （`ensureRunWritableRoots`）。这个函数会建目录，目录的出现必须能追溯到当前插件目录里
   * 的通用资源声明，不能由宿主猜测某个能力开关或会话类型。
   *
   * **判据来自最终 runnable 插件的 run contribution**：平台只汇总通用资源需求，既不
   * 识别能力 key，也不从会话里猜某一种领域运行。依赖策略关掉、加载失败或未激活的插件
   * 不在 `enabledPluginIds`，因此不能凭一条环境变量让平台提前创建目录。
   *
   * 派生运行那份**不给就是 `undefined` 而不是空表**：与命令行那侧同一个形状。
   */
  const platformNeeds = materializePluginRunPlatformNeeds(
    pluginGeneration.registry,
    enabledPluginIds,
  );
  const writableRoots = await ensureRunWritableRoots({
    workspaceRoot: input.workspace.scope.root,
    homedir: input.host.process.homedir,
    platform: process.platform,
    landingDirnames: platformNeeds.landingDirnames,
    delegated: platformNeeds.required,
    readOnly: input.readOnlyRun,
  });
  return {
    experts,
    derivedWritableRoots: writableRoots.delegated,
    mainWritableRoots: writableRoots.main,
    expertPackages: packages,
    ...(summon.packageId === undefined ? {} : { selectedExpertPackageId: summon.packageId }),
    ...(summon.persona === undefined ? {} : { persona: summon.persona }),
    summon,
    /*
     * 模型文档的一次快照：legacy resolve facade 只包尚未迁移的通用消费者；owner-bound
     * facade 只交给运行时物化器，不进共享 AgentConfig。
     *
     * **每次装配读一次**，与能力块那份盘上偏好同一条纪律：本轮的工具表在
     * `createAgent` 那一刻定死，用户中途换档案影响的是下一轮。
     *
     * **每一块还多一道能力块开关。** 两个开关的分工在能力块表上写着：这一道答
     * "许不许用"，模型指派那一格答"用哪个模型"。关掉即整块不装——外发造出来也没人接。
     */
    ...models,
    enabledPluginIds,
    pluginGeneration,
  };
}

/**
 * 本轮模型资源。**读一次模型档案，答多个独立问题。**
 *
 * 抽成一个函数而不是在 `factsOf` 里写两行，是因为**那份文档只该读一次**：读两次的话，
 * 四块能力可能落在同一轮装配里的不同快照上——而那种不一致没有任何一处会报错。
 *
 * 三份都只覆盖 owner-bound 槽（manifest 声明且被 owner 贡献认领），没有「其余的槽」：
 * 明文解析面只交给 owner-bound 物化器，auxiliary access 只交给 run owner，
 * 共享 AgentConfig 只看得到布尔状态面。三者是不同的 frozen 对象。
 */
async function modelResourcesOf(
  input: WiringInput,
  enabledPluginIds: ReadonlySet<string>,
): Promise<{
  readonly modelBindingStatus: PluginModelBindingStatus;
  readonly ownerModelBindings: PluginModelBindingAccess;
  readonly auxiliaryBindings: AuxiliaryModelBindingAccess;
}> {
  const doc = await readModelDoc(input.host.process.docs);
  const slots = materializePluginModelBindingSlots(
    input.host.pluginContributions,
    enabledPluginIds,
  );
  const modelBindingStatus = createPluginModelBindingStatus(doc, slots.ownerBound);
  const ownerModelBindings = createPluginModelBindingAccess(doc, slots.ownerBound);
  const auxiliaryBindings = createAuxiliaryModelBindingAccess(
    doc,
    auxiliaryModelTransport,
    slots.ownerBound,
  );
  return { modelBindingStatus, ownerModelBindings, auxiliaryBindings };
}

/** 配置口袋：**每个能力块一个键**，键名一律由各包导出，这里不抄字面量。 */
function extensionsOf(input: WiringInput, facts: WiringFacts): Record<string, unknown> {
  return {
    [PLUGIN_EXTENSION_SLOTS_CONFIG_KEY]: createPluginExtensionSlotAccess(
      input.host.pluginContributions,
    ),
    [PLUGIN_MODEL_BINDING_STATUS_CONFIG_KEY]: facts.modelBindingStatus,
    // 客户端外观是宿主平台资源；是否有插件消费由目录激活结果决定，宿主不识别消费者。
    ...pluginClientAppearanceExtension(input.host),
    [PLUGIN_CATALOG_CHANGE_CONFIG_KEY]: { emit: (topic?: string) => input.host.emitCatalog(topic) },
  };
}

/** 提示词标志：**每一条都由拥有它的那个包翻译**，这里只负责并起来。 */
function promptFlagsOf(
  catalogFlags: Readonly<Record<string, boolean>>,
  runFlags: Readonly<Record<string, boolean>>,
): Record<string, boolean> {
  return {
    ...catalogFlags,
    // 动态值只能由声明该标志的插件 owner 物化；平台只负责把结果并入本轮提示词。
    ...runFlags,
  };
}

function normalizedContextWindow(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : undefined;
}

/**
 * 插件配置一次装配；各插件的执行体统一由插件槽聚合。
 */
export async function runWiringOf(input: {
  readonly host: ToposHost;
  readonly run: RunContext;
  readonly workspace: WorkspaceContext;
  readonly env: Readonly<Record<string, string>>;
  readonly submit: {
    readonly sessionId: string;
    readonly sandboxMode: string;
    readonly preapproval?: { readonly approvedMode: string } | undefined;
  };
  readonly journal: ReturnType<ToposHost['journalOf']>;
  readonly profile: ModelProfile;
  readonly ask: InputResponder;
}): Promise<{
  readonly wiring: Partial<AgentConfig>;
  readonly enabledPluginIds: ReadonlySet<string>;
  readonly pluginGeneration: PluginContributionGenerationSnapshot;
  readonly writableRootsByMode: WritableRootsByMode;
}> {
  const wiringInput: WiringInput = {
    host: input.host,
    workspace: input.workspace,
    profile: input.profile,
    sessionId: input.submit.sessionId,
    // 无人值守的模式来自预先批准，交互来自提交；只决定建不建落点，不决定选哪一档。
    readOnlyRun:
      (input.submit.preapproval?.approvedMode ?? input.submit.sandboxMode) === 'read-only',
    env: input.env,
    ask: input.ask,
    signal: input.run.signal,
  };
  const facts = await wiringFactsOf(wiringInput);
  const pluginGeneration = facts.pluginGeneration;
  const pluginWiring = await pluginWiringOf(wiringInput, facts, pluginGeneration.registry);
  return {
    wiring: await withPreferenceWiring(
      input.host,
      input.workspace.workspaceId,
      input.submit.sessionId,
      pluginWiring,
    ),
    enabledPluginIds: facts.enabledPluginIds,
    pluginGeneration,
    writableRootsByMode: facts.mainWritableRoots,
  };
}

async function pluginWiringOf(
  input: WiringInput,
  suppliedFacts?: WiringFacts,
  contributions: PluginContributionRegistry | undefined = input.host.pluginContributions,
): Promise<Partial<AgentConfig>> {
  const facts = suppliedFacts ?? (await wiringFactsOf(input));
  const contextWindow = normalizedContextWindow(input.profile.contextWindow);
  const pluginRun = await materializePluginRunContributions(
    contributions,
    {
      workspace: input.workspace,
      model: {
        ...(contextWindow === undefined ? {} : { contextWindowTokens: contextWindow }),
      },
      policy: {
        automaticModelHistoryRewrite: autoCompactEnabled(
          readDesktopConfig(input.host.process.home),
        ),
      },
      experts: facts.experts,
      expertPackages: facts.expertPackages,
      delegatedWritableRootsByMode: facts.derivedWritableRoots,
      sessionId: input.sessionId,
      environment: input.env,
      summon: runSummonOf(input, facts.summon),
      ...(facts.selectedExpertPackageId === undefined
        ? {}
        : { selectedExpertPackageId: facts.selectedExpertPackageId }),
    },
    facts.enabledPluginIds,
    facts.auxiliaryBindings,
  );
  const platformExtensions = extensionsOf(input, facts);
  for (const key of Object.keys(pluginRun.extensions)) {
    if (Object.hasOwn(platformExtensions, key)) {
      throw new Error(`PLUGIN_RUN_EXTENSION_SHADOWS_PLATFORM：${key}`);
    }
  }
  const extensions = { ...platformExtensions, ...pluginRun.extensions };
  const catalog = materializeAgentContributions(
    contributions,
    facts.enabledPluginIds,
    undefined,
    facts.ownerModelBindings,
  );
  assertPluginVarsDoNotShadowPlatform(pluginRun.promptVars);
  // 已启用插件在 manifest 里声明的数据用途与内部词；与提示词目录用同一份启用集合。
  const declared = declaredInternalsOfSnapshot(facts.pluginGeneration, facts.enabledPluginIds);
  const deferred = resolveDeferredToolGroups(facts.pluginGeneration, facts.enabledPluginIds);
  // 名称索引、正文来源与提示词变量由各插件从上面的通用事实原子物化。
  return {
    runtimeStoragePurposes: declared.storagePurposes,
    // 已启用插件在 manifest 里声明的延迟加载组；与提示词目录、内部词用同一份启用集合。
    // 撞名的组已退回常驻；留不留痕由 core 按本次最终工具表决定。
    deferredToolGroups: deferred.groups,
    deferredToolGroupRejections: deferred.rejections,
    /*
     * **被召唤那一位的正文**（`topos-expert-market` 第 8 步）。它由 core 的
     * `overridesOf` → `personaOverrideOf` → `applySectionOverrides` 把 `persona`
     * 那一节**整个换掉**，不是追加。
     *
     * **`toolNames` 刻意不填**（D4 边界①的裁决）：倾向「照用专家的 tools / mode」的
     * 前提是专家**声明过**自己的工具面，而专家包的清单里刻意没有这一栏
     * （`expert/roster.ts`：能在数据里写下自己的工具面，等于白名单不存在）。唯一
     * 现成的那份 `EXPERT_PACKAGE_DEFAULTS` 自己写着它是**成员**的工具面（只读那一套）
     * ——拿它裁被召唤的人，结果是「召唤了前端开发工程师之后写不了文件」，而用户在
     * 提交时自己选的沙箱档位说的是另一回事，界面同样说不出为什么。
     * 落点已经在这儿：清单里将来真有那一栏时，填的就是这个字段。
     */
    ...(facts.persona === undefined ? {} : { expert: { definition: facts.persona } }),
    optionalExpertToolNames: pluginRun.optionalExpertToolNames,
    toolExtensions: catalog.toolExtensions,
    /*
     * **派生运行那一层的三条**。它们此前是 core 的 `BUILTIN_AGENT_EXTENSIONS`，
     * 顺序逐字照搬（收孤儿 → 派生运行面 → 成员名册）：三条今天在工具表上不重叠、
     * 在收场上都只是 `await`，但把顺序写下来比让它随 import 漂移强。
     */
    agentExtensions: catalog.agentExtensions,
    runInterceptors: catalog.runInterceptors,
    extensions,
    promptContext: {
      flags: promptFlagsOf(
        catalogPluginPromptsOf(
          input.host,
          facts.enabledPluginIds,
          contributions,
          new Set(facts.pluginGeneration.plugins.map((plugin) => plugin.id)),
        ).flags,
        pluginRun.promptFlags,
      ),
      /**
       * 团章三样 + 专家清单 + 扩展能力清单。**核心闭集里已经没有它们了**，
       * 重名闸保证不会被兜底值压掉。
       */
      vars: {
        ...pluginRun.promptVars,
        // 句式「内部结构（{{…}}事件流、工具名）」在零声明时退化为只含平台词，语法仍完整。
        [PLUGIN_INTERNAL_TERMS_VAR]: declared.internalTerms.map((term) => `${term}、`).join(''),
      },
    },
  };
}

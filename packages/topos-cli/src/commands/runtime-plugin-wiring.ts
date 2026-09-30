/**
 * 十一个随包能力块往 `AgentConfig` 上挂的那四个键，**一处产出**。
 *
 * 与 `runtime-plugins.ts` 是两回事：那边是外部包的授信与加载，这边是同仓插件的装配。
 * 与 `runtime-capabilities.ts` 也是两回事：那边算"这台机器这一次的事实"
 * （壳、沙箱、专家、技能名称、图像外发），把结论递进来；这边只做**纯粹的拼装**，
 * 不读盘、不探测、不 await——这也是本文件里所有入参都是算好的值的原因。
 */
import { randomUUID } from 'node:crypto';

import type {
  AgentConfig,
  GeneratedImageBytes,
  ImageDescribeCall,
  ImageGenerateCall,
  InputResponder,
  ToolExtension,
  WorkspaceContext,
} from '@topos/core';

import {
  ARTIFACT_CONFIG_KEY,
  artifactPromptFlags,
  artifactToolExtension,
  type ArtifactRuntimeConfig,
} from '@topos/plugin-artifact';
import { isUsableAutomationUserId } from '@topos/plugin-automation';
import {
  AUTOMATION_CONFIG_KEY,
  AUTOMATION_PROMPT_FLAG,
  automationToolExtension,
  type AutomationToolExtensionOptions,
} from '@topos/plugin-automation/node';
import {
  CONTEXT_CONFIG_KEY,
  CONTEXT_PROMPT_FLAG,
  blobReadToolExtension,
} from '@topos/plugin-context';
import {
  IMAGE_GENERATION_CONFIG_KEY,
  imageGenerationToolExtension,
} from '@topos/plugin-image-generation';
import {
  IMAGE_UNDERSTANDING_CONFIG_KEY,
  imageUnderstandingToolExtension,
} from '@topos/plugin-image-understanding';
import {
  MEMORY_CONFIG_KEY,
  MEMORY_PROMPT_FLAG,
  memoryEmbeddingConfigFor,
  memoryToolExtension,
  type EmbeddingProvider,
  type MemoryConfig,
} from '@topos/plugin-memory';
import { createFileMemoryMutationCoordinator } from '@topos/plugin-memory/node';
import {
  SKILL_CONFIG_KEY,
  skillPromptFlags,
  skillPromptVars,
  skillToolExtension,
} from '@topos/plugin-skill';
import {
  SUBAGENT_CONFIG_KEY,
  subagentAgentExtension,
  subagentPromptFlags,
  subagentPromptVars,
} from '@topos/plugin-subagent';
import {
  TEAM_CONFIG_KEY,
  teamAgentExtension,
  teamPromptFlags,
  teamPromptVarsOf,
  teamToolExtension,
  teamWorkContribution,
  type TeamRuntimeConfig,
} from '@topos/plugin-team';
import {
  WIKI_NAMESPACE,
  wikiPromptFlags,
  wikiToolExtension,
  type WikiConfig,
} from '@topos/plugin-wiki';
import {
  APPROVAL_PROMPT_FLAG,
  WORK_CONFIG_KEY,
  WORK_PROMPT_FLAG,
  workAgentExtension,
  workToolExtension,
  type WorkConfig,
} from '@topos/plugin-work';
import {
  WORKFLOW_CONFIG_KEY,
  WORKFLOW_PROMPT_FLAG,
  workflowToolExtension,
} from '@topos/plugin-workflow';
import { createNodeWorkflowSource } from '@topos/plugin-workflow/node';
import {
  materializeAgentContributions,
  type PluginContributionRegistry,
} from '@topos/plugin-runtime';

import { automationSchedulerProbeFor } from './automation-scheduler.js';
import { ENV_KEYS, capabilityEnabled, contextWindowOf, type EnvTable } from './config.js';
import type { ExpertSuite } from './expert-team.js';
import {
  DEFAULT_RETRYABLE_FAILURE_BUDGET,
  DEFAULT_TOOL_FAILURE_BUDGET,
} from './runtime-options.js';

/**
 * **这台宿主给产物那一块的配置，只此一份。**
 *
 * 空配置即取插件自己的缺省（`out/` / `drafts/`、缺省保留策略）——宿主不替它决定。
 * 提成常量是因为它有**两个读者**：下面 `[ARTIFACT_CONFIG_KEY]` 那一格，以及
 * `runtime-capabilities.ts` 里算"派生运行能写哪儿"的那一步（要按同一份配置算落点）。
 * 各写一个字面量的那天，两处会对"交付目录叫什么"给出不同答案，而不一致没有任何一处
 * 会报错——派出去的子代理拿着一件必然回 `path-outside-workspace` 的交付工具，
 * 同时一个谁也不用的目录被开成可写根。桌面宿主那边是同一个常量、同一个理由。
 */
export const CLI_ARTIFACT_CONFIG: ArtifactRuntimeConfig = Object.freeze({});

function agentExtensionsWithCatalog(
  catalog: ReturnType<typeof materializeAgentContributions>,
): NonNullable<AgentConfig['agentExtensions']> {
  return catalog.catalogActive
    ? catalog.agentExtensions
    : [workAgentExtension(), subagentAgentExtension(), teamAgentExtension()];
}

function capabilitySwitches(env: EnvTable): {
  readonly workflow: boolean;
  readonly subagent: boolean;
} {
  return {
    workflow: capabilityEnabled(env, ENV_KEYS.workflow),
    subagent: capabilityEnabled(env, ENV_KEYS.subagent),
  };
}

function memoryFactsOf(
  workspace: WorkspaceContext,
  env: EnvTable,
  embedding: EmbeddingProvider | undefined,
): { readonly contextWindow: number | undefined; readonly memory: MemoryConfig } {
  const contextWindow = contextWindowOf(env);
  return { contextWindow, memory: memoryConfigOf(workspace, contextWindow, embedding) };
}

function workflowExtensionConfig(
  enabled: boolean,
  workspace: WorkspaceContext,
): Readonly<Record<string, unknown>> {
  return enabled
    ? {
        [WORKFLOW_CONFIG_KEY]: {
          source: createNodeWorkflowSource({ dir: workspace.scope.paths.workflows }),
        },
      }
    : {};
}

function modelExtensionConfig(modelPorts: CapabilityModelPorts): Readonly<Record<string, unknown>> {
  return {
    ...(modelPorts.describe === undefined
      ? {}
      : { [IMAGE_UNDERSTANDING_CONFIG_KEY]: { port: { describe: modelPorts.describe } } }),
    ...(modelPorts.generate === undefined
      ? {}
      : { [IMAGE_GENERATION_CONFIG_KEY]: { port: { generate: modelPorts.generate } } }),
  };
}

/**
 * 定时任务这一块往这次运行里挂的两样：**工具贡献，与那一节提示词的标志**。
 *
 * ## 两样由一个函数产出，标志**从工具贡献推导**
 *
 * `runtime-plugin-wiring.ts` 纪律第 3 条要的是"标志条件与工具那一侧逐字同义"。同一个
 * 表达式写两遍是**同义**，但不是**不可分岔**：下一个人给工具那一侧加一个条件，标志
 * 那一行不会有任何一处提醒他。于是这里把关系倒过来——标志的值就是"这次到底贡献出了
 * 工具没有"，两者由构造保证一致，不靠两处各写一遍恰好相同。
 *
 * §7 落地时这一格是**恒假**，那不是占位：那时命令行这一支还没有工具与存储，置真得到
 * 的正是纪律第 3 条点名的组合——提示词整整一节在教模型用 `automation_create`，而工具
 * 表里一件都没有，模型会照着说明去调一个不存在的工具。本轮把工具装上了，这一格才跟着
 * 变真；**变真的原因是工具装上了，不是有人把 `false` 改成了 `true`**。
 *
 * ## 本宿主不给第二个开关，但有一格**存不存得下**的前提
 *
 * 与知识库 / 记忆 / 交付面 / 技能同一条（见下面 `wiki` 那一段）：桌面端在「插件」页上
 * 关得掉这一块，而命令行没有任何界面碰得到它。再加一个只能靠环境变量拨的开关，得到的
 * 是一台机器上两个都能让这四件工具消失的地方，而这边没有一处说得出这次是哪一个在起
 * 作用。**于是这里没有开关**。
 *
 * 唯一的前提是**这个用户标识存得下定时任务**，判据走 `isUsableAutomationUserId`
 * ——**与存储层的 `assertUserId` 同一把尺子**（`userId` 只当路径段用，挡的是空串、
 * 首尾空白、`.`、`..`、`/`、`\`、控制字符，以及超过 255 字节的长度）。
 *
 * **这里刻意不复述那把尺子的细则**，上面那一串只是给读者一个量级感：真正的判据在
 * `isUsableAutomationUserId` 里，它自己就是委托 `assertUserId` 的。逐条抄一份的下场
 * 这一格已经吃过一次——长度上限那一档加进实现之后，这段说明漏了它，于是同一把尺子
 * 在两处有两个说法，而漂开的那一刻没有任何一处会报错。
 *
 * ## 这一格曾经用错过尺子，代价是这块能力整个静默消失
 *
 * 它一度拿 `isSafeAutomationId`——那是**任务标识**那把尺子（"文件名与事件流 id 的
 * 交集"，只收 ASCII 字母数字与 `. _ -`），而 `topos init` 的用户名一格收中文，它
 * 自己那条用例填的就是「小明」。
 *
 * 后果不是报错，是**沉默**：这类用户在这一路上四件工具一件都不装，而下面那行推导
 * 会把提示词标志一并推成假——**那个"两样由构造保证同进同出"的设计在这里帮了倒忙，
 * 它保证的是一起消失**。于是模型不知道自己有这个能力，用户说"每天九点给我汇总"，
 * 它就在回答里答应下来，而沿途零告警、零日志。**那正是这整块功能存在的理由本身。**
 *
 * 存储层那一半在插件包里修掉了（`assertUserId`），而这里一度还握着旧的那把——
 * **两把尺子不同步比任何一把单独用错都难查**，因为存得下与装得上给出了相反的答案。
 * 现在两处共用同一个谓词，"存得下吗"这个问题在全仓只有一个答案。
 *
 * 真的走到不可用那一档（空白 / `..` / 控制字符）时，这一格仍然是**降级而不是崩**：
 * 存不下就整块不装，其余照跑。
 *
 * ## 探针递的是一个每次现问的闭包
 *
 * 理由与桌面宿主那一侧一字不差（`run-wiring.ts`）：后台服务可能在会话开着的过程中
 * 起来或退出，而工具贡献在装配那一刻求值。当场取一份读数的话，一个中途启动了后台
 * 服务的用户会一直读到"未在运行"。**这里因此没有任何读盘发生**，与本文件"只做拼装"
 * 那条一致——闭包在工具被调用时才去读那份心跳。
 */
function automationWiringOf(workspace: WorkspaceContext): {
  readonly tools: readonly ToolExtension[];
  readonly promptFlag: boolean;
  readonly config?: AutomationToolExtensionOptions;
} {
  if (!isUsableAutomationUserId(workspace.userId)) {
    return { tools: [], promptFlag: false };
  }
  const config = { scheduler: automationSchedulerProbeFor(workspace.process.home) };
  return { tools: [automationToolExtension(config)], promptFlag: true, config };
}

function capabilityFactsOf(workspace: WorkspaceContext, modelPorts: CapabilityModelPorts) {
  return {
    wiki: { imageUnderstanding: modelPorts.describe !== undefined } satisfies WikiConfig,
    automation: automationWiringOf(workspace),
  };
}

interface PromptFlagInput {
  /** 这个进程装起来的内核插件各自的标志。**排在最前面**，理由见下面。 */
  readonly pluginPromptFlags: Readonly<Record<string, boolean>>;
  /** 这次装配的配置口袋。半数标志问的就是"里面有没有这一块的键"。 */
  readonly extensions: Readonly<Record<string, unknown>>;
  readonly work: boolean;
  readonly workflow: boolean;
  /** 定时任务那一节。**由工具贡献推导出来**（`automationWiringOf`），不是一个开关。 */
  readonly automation: boolean;
}

/**
 * 这一轮系统提示词的**全部标志，一处产出**。
 *
 * 单独一个函数而不是留在 `pluginWiringOf` 的返回字面量里：那个函数已经贴着行数上限，
 * 而这一块本来就是一件独立的事——**桌面宿主那侧也是这个形状**（`run-wiring.ts` 的
 * `promptFlagsOf`），两个组合根在同一件事上长得一样，读的人少一次对照。
 *
 * **每一格都要有值，哪怕是假。** 目录在 `openWorkspace` 那一刻是无条件加的，而 `when`
 * 引用一个未声明的标志是**抛错**不是当假——漏一格，`assemblePrompt` 抛 `UNKNOWN_FLAG`，
 * 整份系统提示词当场装不出来、整次运行起不来。
 */
function promptFlagsOf(input: PromptFlagInput): Readonly<Record<string, boolean>> {
  const { extensions } = input;
  return {
    /*
     * **三方内核插件那一批排在最前面。** `plugin.` 前缀与下面这些名字不相交，
     * 顺序写下来的意思是"三方的压不掉自家的"；真撞上时 core 那一侧还有
     * `assertNoShadowedFlags` 兜着。
     */
    ...input.pluginPromptFlags,
    externalAgent: false,
    [WORKFLOW_PROMPT_FLAG]: input.work && input.workflow,
    [MEMORY_PROMPT_FLAG]: true,
    [WORK_PROMPT_FLAG]: input.work,
    /*
     * 审批那一节跟着工作项走（它讲的是"需要审批的工作项怎么登记"），而它还要求
     * 这次部署真的有应答通道——命令行的 `ask` 是无条件装的。与 core 里那条
     * `work && (permission || ask)` 逐字同义。
     */
    [APPROVAL_PROMPT_FLAG]: input.work,
    ...subagentPromptFlags({ extensions }),
    ...teamPromptFlags({ extensions }),
    ...artifactPromptFlags({ extensions }),
    ...skillPromptFlags({ extensions }),
    /*
     * 知识库那一组。**无条件并进来**（本包这一块本来就无条件装）。
     *
     * **读的是 `extensions`，与上面几行一字不差**：那个函数问的是"配置口袋里有没有
     * 这一块的键"。把 `wiki` 那个对象直接递进去，它只会看到 `undefined` 的
     * `extensions`，于是**标志恒假**——目录在、工具在、那一节永远不渲染，
     * 而一个字都不报。
     */
    ...wikiPromptFlags({ extensions }),
    /*
     * 定时任务那一节。**判据就是那批工具装没装**，不是一个写死的 `true`
     * （`automationWiringOf` 的返回值，两样由构造保证同进同出）。
     *
     * 目录在 `runtime-scopes.ts` 里是无条件加的——标志与目录必须同进同出，
     * 未声明的标志会让 `assemblePrompt` 抛 `UNKNOWN_FLAG` 打死整份提示词。
     *
     * §7 落地时这一格恒假，而那不是占位：那时这个宿主一件相关工具都没装，置真
     * 得到的正是本文件纪律第 3 条点名的组合——"提示词说你有、工具表里却没有"。
     * 本轮工具装上了，这一格才跟着变真。
     */
    [AUTOMATION_PROMPT_FLAG]: input.automation,
    /*
     * **恒假**：这一节讲的是"运行时会替你压缩历史"，而本包给的一律是
     * `mode: 'notify'`——一条压缩策略都不装，说这句话就是骗模型。
     * 装上上下文配置之后它仍然恒假，理由从"配置缺席"换成了"那一档不压缩"，
     * 而两者对这一节是同一个答案。
     *
     * 如实记一笔已知欠账：同一节里还有一段讲的是溢出回读（"按定位符回读"），
     * 而溢出**是装着的**。两件事共用一个标志，于是命令行上模型手里有 `blob_read`
     * 却没被告知过它。这是搬家**之前就有**的形态（那时 `compaction` 的判据同样是
     * `context?.mode === 'auto'`，而本包从不设 `context`），本次一字未改。
     */
    [CONTEXT_PROMPT_FLAG]: false,
  };
}

/** 三个可选模型端口；每一项都只在对应能力已绑定模型档案时存在。 */
export interface CapabilityModelPorts {
  readonly describe: ((input: ImageDescribeCall) => Promise<string>) | undefined;
  readonly generate: ((input: ImageGenerateCall) => Promise<GeneratedImageBytes>) | undefined;
  readonly embedding?: EmbeddingProvider | undefined;
}

function memoryConfigOf(
  workspace: WorkspaceContext,
  contextWindow: number | undefined,
  embedding: EmbeddingProvider | undefined,
): MemoryConfig {
  return {
    coordinator: createFileMemoryMutationCoordinator({ root: workspace.process.home }),
    ...(contextWindow === undefined ? {} : { contextWindowTokens: contextWindow }),
    ...memoryEmbeddingConfigFor(workspace, embedding),
  };
}

/**
 * 三个插件往这次运行里挂的东西：工具贡献 · 配置口袋 · 提示词标志。
 *
 * ## 为什么三样一起在这一个函数里给
 *
 * 它们各自都是 `AgentConfig` 上的**一个键**，而这份配置是靠若干次 `...` 展开拼起来
 * 的——同一个键写两处，后写的把前一处整个盖掉，且**没有任何一处会报错**。
 * `extraTools` 已经在桌面那侧栽过一次（两个分支各写一个，一类工具悄悄消失）。
 * 于是这里的规矩是：**每个键只由一个函数产出**，插件之间的合并发生在这个函数体内，
 * 一眼看得全。这也是不给 `extensions` 配一个 `mergeExtensions` 帮手的理由——
 * 要合并的地方只有这一处，而这一处是个对象字面量。
 *
 * ## 三条纪律，各自的失败形态
 *
 *  1. **工具走 `toolExtensions` 而不是 `extraTools`**：前者在**装配之后**才求值，
 *     因此拿得到这次装配真正在用的那一份 `WorkStore` / `RunContext`。走 `extraTools`
 *     的话插件只能另造一份存储，于是流程落下的子树发不出 `work.delta`，界面上的
 *     任务列表要等下一次 `work_*` 调用才追上。
 *  2. **标志必须无条件声明**（值可以是假）：目录在 `openWorkspace` 里无条件加了，
 *     而 `when` 引用未声明的标志是**抛错**不是当假——整份系统提示词当场装不出来。
 *  3. **标志条件与工具那一侧逐字同义**：一个"提示词说你有流程、工具表里却没有"
 *     的组合，模型会照着说明去调一个不存在的工具。
 */
export function pluginWiringOf(
  workspace: WorkspaceContext,
  env: EnvTable,
  work: boolean,
  team: TeamRuntimeConfig | undefined,
  lifecycleId: string,
  maxTurns: number,
  /**
   * 这一次的专家：**来源与数量一起递进来**（数一遍要 await，而本函数
   * 是同步的），两样必须出自同一个对象——`expertSuiteOf` 保证了这一点。
   *
   * 清单此前是 core 闭集里的一个变量，而唯一插值到它的 `66-subagent.md` 随子代理
   * 外置走了——节走了变量就得跟着走，否则核心那份兜底值会压掉这里递进来的真值。
   */
  experts: ExpertSuite,
  /**
   * 这一次可发现的技能名称。**与专家那一栏同一条理由**（列表要 await，本函数是同步的）。
   *
   * 只递名称，不递描述与正文：完整清单从前每轮必发 2,287 字符；后来只递数量又让模型
   * 经常完全不查。名称索引负责发现，完整信息仍由不给 `name` 的 `Skill` 按需取。
   *
   * 漏递它的现象是**不响**：那一节照常渲染，名称被插件那句兜底话顶掉。
   */
  skillNames: readonly string[],
  /**
   * 内核级插件贡献的工具。**接在这一个函数里**，与七个能力块共用同一个键——
   * `toolExtensions` 只由本函数产出，写两处的话后写的把前一处整个盖掉且不报错。
   */
  pluginTools: readonly ToolExtension[],
  /**
   * 图像与记忆检索各自的模型端口。**由调用方从共用的那份模型档案算好递进来**
   * （`readSystemConfig` 是异步的，而本函数是同步的），哪一块没被指派模型档案，
   * 哪一块就是 `undefined`、整块不装。
   *
   * 三项分开递：它们是三次不同的指派与账单，而且识图只读、生图会写盘、向量化只增强
   * 召回质量。没有向量端口时记忆仍保持本地词法基线。
   *
   * 端点与密钥**不进能力包的任何一处**：它们闭在这三次外发里，由 core 造；各插件
   * 一个字节都不出网，并由包内审计守住边界。
   */
  modelPorts: CapabilityModelPorts,
  /**
   * 这个进程装起来的内核插件各自的**提示词标志**（`bootCliKernelPlugins` 算好递进来）。
   *
   * **它与那批插件的提示词目录同进同出**，而目录在 `openWorkspace` 那一刻就拼进
   * `promptDirs` 了：目录进了而这里漏了，`assemblePrompt` 对 `when: plugin.<id>` 抛
   * `UNKNOWN_FLAG`——**整份系统提示词当场装不出来**，一个第三方目录就能把整次运行
   * 打死。两样在 `promptContributionsOf` 一处算出来，正是为了让"漏一样"没有发生的
   * 余地；这里只负责并进去。
   */
  pluginPromptFlags: Readonly<Record<string, boolean>>,
  /**
   * **派生运行（子代理 / 团队成员）的额外可写根**，绝对路径，且目录已经建好。
   *
   * 由调用方算好递进来，理由与上面几栏一字不差：算它要读盘（交付与草稿两个目录必须
   * 先存在，否则 Linux 的 bwrap 后端对不存在的 `--bind` source 直接 `die()`），
   * 而本函数是同步的、只做拼装。
   *
   * **不给就是一个根都不开**，形状取 `undefined` 而不是空表——理由是与桌面宿主保持
   * 同一个形状，**不是**因为下游分得开：`resolveSandboxPolicy` 对入参 `undefined` 与
   * `[]` 产出的策略对象逐字节相同（`policy.ts` 里那句"空表与不声明不是一回事"说的是
   * 它的**输出**，不是入参）。
   */
  derivedWritableRoots: readonly string[] | undefined,
  /**
   * 本次运行的提问应答通道。**`subagent_start` 用它在派发之前问用户一句**
   * （展示专家名与任务说明全文）。
   *
   * 递的是 `respondersOf(channel).ask`——与技能安装那件工具、与 MCP 的 elicitation
   * 用的是同一个：另造一份的话，那道题会走一条界面不认识的通道。
   *
   * **非交互模式不需要在这里判**：那时 `drive.ts` 的 `onPrompt` 缺席，这条通道如实回
   * `unavailable`，而工具面把它当作"这一档确认不存在"照常派（理由写在 `tools.ts` 的
   * `dispatchRefusal` 上）。在这里改成条件递，等于把同一件事判两遍。
   */
  ask: InputResponder,
  pluginContributions?: PluginContributionRegistry,
): Partial<AgentConfig> {
  const catalog = materializeAgentContributions(pluginContributions);
  const { workflow, subagent } = capabilitySwitches(env);
  /*
   * 上下文窗口。**与状态栏、`/context` 读同一句解析**（`contextWindowOf`）：
   * 各写一份的话，"什么算配了"会有两个答案，而分岔的现象是百分比显示得好好的、
   * 上下文管理却整块没装。
   */
  const { contextWindow, memory } = memoryFactsOf(workspace, env, modelPorts.embedding);
  /*
   * **团队要往工作项面加两样**（那一支执行者 + 那一道闸），而它们必须写在工作项那个
   * 键里。两样一起给、由 `teamWorkContribution` 一处产出：只配了其中一样的部署会得到
   * 一棵**判不出归属**的树。
   *
   * 命令行**不给 `executors`**：它没有执行体注册表（那要起进程、起运行，本包一次性
   * 跑完就退）。与搬家之前一字不差——指派给成员或后台作业的项在命令行上不会自己跑。
   */
  const workConfig: WorkConfig = {
    lifecycleId,
    ...(team === undefined ? {} : teamWorkContribution(team)),
  };
  /*
   * **知识库这一块的配置，一处算出来，三处用同一个引用。**
   *
   * 它是配置口袋里那个键、`wikiToolExtension` 的入参、以及 `wikiPromptFlags` 的入参
   * ——三样必须是同一份事实，各算一遍的话「这一块装没装」在一次装配里会有三个答案。
   *
   * **本包不给第二个开关**（没有 `ENV_KEYS.wiki` 这种东西），与记忆 / 交付面 / 技能
   * 三块同一条：它无条件装上。桌面端那边界面上关得掉（`CAPABILITY_BLOCKS` 有
   * `wiki` 那一格），而命令行没有任何界面碰得到它——加一个只能靠环境变量拨的开关，
   * 得到的是一台机器上两个都能让工具消失的地方，而这边没有一处说得出这次是哪一个。
   *
   * 那格 `imageUnderstanding` 取的是**外发在不在**：识图那件工具是不是真在模型手里，
   * 判据就是这一格（指派过模型档案才有）。知识库要如实回答「这张图读得了吗」，
   * 而不是「那一块的开关拨到了哪」。
   */
  const { wiki, automation } = capabilityFactsOf(workspace, modelPorts);
  /*
   * 定时任务那一块：**工具与标志一处产出**，理由与失败形态见 `automationWiringOf`。
   */
  const extensions = {
    ...(work ? { [WORK_CONFIG_KEY]: workConfig } : {}),
    ...workflowExtensionConfig(workflow, workspace),
    ...(automation.config === undefined ? {} : { [AUTOMATION_CONFIG_KEY]: automation.config }),
    ...(subagent
      ? {
          [SUBAGENT_CONFIG_KEY]: {
            experts: experts.source,
            /*
             * **专家自己的那份正文递下去**（`topos-expert-market` 已知口子 ⑧）。
             * 少这一行，一个专家包里的成员被派出去时用的仍是宿主的人格，
             * 而它自己那几百行正文一个字都到不了模型。
             */
            definitions: experts.definitions,
            lifecycleId,
            newId: () => randomUUID(),
            // 子代理吃同一份预算：它半路撞上限同样是"停在原地"，
            // 而父代理拿回的会是一份没做完却看着像结论的东西。
            maxTurns,
            /*
             * **失败预算同理，而且这里比父代理更要紧。**
             *
             * 实测事故的现场正是子代理：一个只读专家换了十几种写法去写文件，
             * 第 12 次撞满库的缺省预算，一份已经做完的摘要当垃圾丢掉。父代理调大了
             * 而这里不调，那次事故原样保留。
             */
            maxToolFailures: DEFAULT_TOOL_FAILURE_BUDGET,
            maxRetryableFailures: DEFAULT_RETRYABLE_FAILURE_BUDGET,
            /*
             * **派发之前问用户一句**（展示专家名与任务说明全文）。
             *
             * 与桌面宿主同一条：任务说明是子代理唯一的输入，而用户此前对它零可见性。
             * 交互模式下终端上会摆出那道题；非交互模式下这条通道如实回 `unavailable`，
             * 工具面把它当作"这一档确认不存在"照常派——两种模式的差别因此是明确的降级，
             * 不是"脚本里派不动人"。
             */
            ask,
            /*
             * **派生运行的额外可写根，由调用方算好递进来。**
             *
             * `childAgentConfig` 把这一格**整个换掉、不继承父代理那一份**，于是漏了
             * 这一行的后果有两个方向，两个都不响：一个 `workspace-write` 的子代理
             * 跑 `npm install` 会当场 `EPERM`（`~/.npm` 不在它的可写根里了，正是
             * `defaultWritableRootsFor` 上记着的那个故障），而一个只读的子代理
             * 手里那两件交付工具调用了必然失败。
             *
             * **与桌面宿主同一份算法**（`ensureArtifactLandingRoots` + 同一个
             * `defaultWritableRootsFor`）：两个组合根在这件事上分家的现象是
             * "命令行里交得出、客户端里交不出"，而两边的代码都看不出哪儿错了。
             */
            extraWritableRoots: derivedWritableRoots,
          },
        }
      : {}),
    /*
     * 成员那一侧同一份（理由见上面子代理那一格）。这个宿主今天没有工作项执行体、
     * 因而不真的起成员，但配置该是对的那一份——等哪天接上执行体，缺的那一格
     * 不会有任何一处提醒。
     */
    ...(team === undefined
      ? {}
      : { [TEAM_CONFIG_KEY]: { ...team, extraWritableRoots: derivedWritableRoots } }),
    [MEMORY_CONFIG_KEY]: memory,
    /*
     * **交付面无条件装上**，与从前那个"缺省为真"的 `artifactTools` 逐字同义：
     * 产出交付物是任务的正常组成部分，而资料库不需要任何外部通道
     * （不像 `ask_user` 要应答通道）。这里给的是一份空配置——约定输出目录、
     * 保留策略都取插件自己的缺省，宿主不替它决定。
     */
    [ARTIFACT_CONFIG_KEY]: CLI_ARTIFACT_CONFIG,
    /*
     * **技能无条件装上**，与它从前在 `DEFAULT_TOOL_NAMES` 里当第一项逐字同义
     * （"顺序即呈现顺序：技能在前，它决定怎么干"）。这里给的是一份空配置——
     * 来源取插件自己的三层叠加缺省（`<ws>/skills` > `<home>/skills` > 包自带），
     * 宿主另给一份目录的话，两份配置必然漂移。
     *
     * 不装的后果**不响**：模型看不见清单、也没有 `Skill`，它不会报错，
     * 只会把每件事从头自己想一遍——而包里预制的那批做法说明一个字都用不上。
     */
    [SKILL_CONFIG_KEY]: {},
    /*
     * **图像那两块：给了外发才装，而且各给各的。** 指派本身就是那个开关——用户在桌面端
     * 「插件」页上为某一块指派了模型档案才有它，而那份档案与桌面端共用同一个文件。
     *
     * 本包**不给第二个开关**（没有 `ENV_KEYS.image*` 这种东西）：那样一台机器上就有两个
     * 都能让 `image_describe` 消失的地方，而命令行里没有任何一处说得出这次是哪一个在
     * 起作用。要临时关掉，取消那一块的指派即可。
     */
    ...modelExtensionConfig(modelPorts),
    /*
     * **上下文管理：配了窗口就装，没配就整块不装。**
     *
     * 从前这里一个键都不给，理由是"本包不猜一个上限"——那一半今天仍然成立，
     * 也仍然照办（见下面 `undefined` 那一支）。但它当初连**配了的那种情形**一起
     * 挡掉了，而那是另一回事：用户把 `TOPOS_MODEL_CONTEXT_WINDOW` 填得明明白白，
     * 得到的仍然是零，那个数只喂状态栏与 `/context` 的显示。**配了也没用 = 配置项
     * 是摆设**，且没有任何一处说得出来。
     *
     * **不跟桌面那侧的假定值**（`ASSUMED_CONTEXT_WINDOW`，今天是 1M）。两个组合根的
     * 装配本来就不必相同，而这里的差别有它自己的理由：桌面那侧当初必须假定，是因为
     * 它对"没配窗口"的降级**看不见**；命令行早就有一种看得见的形态——状态栏与
     * `/context` 不显示百分比。看得见的降级不需要用一个猜出来的数去补。
     *
     * **一律 `notify`，不装自动压缩。** 压缩改写模型看到的历史，那是宿主必须自己做的
     * 决定，而本包**没有任何一处关得掉它**（桌面那侧有 `autoCompact` 那一格）。
     * 在没有开关之前替用户选 `auto`，等于让他某天发现自己的对话被悄悄折叠了。
     */
    ...(contextWindow === undefined
      ? {}
      : { [CONTEXT_CONFIG_KEY]: { limitTokens: contextWindow, mode: 'notify', lifecycleId } }),
    /*
     * **知识库无条件装上**（理由见上面 `wiki` 那个常量）。这个键同时是那一块的开关
     * 与它唯一的配置入口——那个包读不到本宿主的任何一张表。
     */
    [WIKI_NAMESPACE]: wiki,
  };
  return {
    toolExtensions: [
      ...(catalog.catalogActive
        ? []
        : [
            ...(work ? [workToolExtension()] : []),
            teamToolExtension(),
            /*
             * "没有工作项就整块不装"这条判定**在插件那一侧**（拿不到存储即返回空表），
             * 因此这里只判部署开关，不再重复一遍 `work &&`。
             */
            ...(workflow
              ? [
                  workflowToolExtension({
                    source: createNodeWorkflowSource({ dir: workspace.scope.paths.workflows }),
                  }),
                ]
              : []),
            /*
             * **记忆没有开关**，与从前那行 `memory: {}` 逐字同义。落点与寿命一并交给
             * 标准布局（`<ws>/memory`、`<home>/users/<uid>/memory`）：宿主另给一份目录，
             * 两份配置必然漂移。
             *
             * 不拨的后果**没有任何现象**：工具表里少三条，模型不报错，它会转头用 `Write`
             * 把「用户叫小明」写进 `files/notes/user-profile.md`，看上去还挺像回事。
             */
            memoryToolExtension(memory),
            /*
             * 产物四件套。**必须与上面那个配置键同进同出**：只给键不给贡献，得到的是
             * 一段"教它用 `artifact_publish`"却没有那个工具的提示词，而且**不响**。
             */
            artifactToolExtension(),
            /*
             * `Skill`。**必须与上面那个配置键同进同出**：只给键不给贡献，得到的是一段
             * "先看清单、再用 `Skill` 取正文"却没有那个工具的提示词，而且**不响**。
             *
             * 走 `toolExtensions` 而不是 `extraTools`：来源缺省要从 `run` 上的工作区推
             * （三层叠加的第一层是 `<ws>/skills`），而造 `extraTools` 的时候 `run` 还不存在。
             */
            skillToolExtension(),
            /*
             * 溢出内容的回读（`blob_read`）。**跟着溢出策略走**，而溢出**默认装上**——
             * 不装的话一次 `yes` 就能把上下文撑爆。本包不给 `SPILL_CONFIG_KEY`，
             * 也就是要那个默认。
             */
            blobReadToolExtension(),
            /*
             * 图像那两块，**各一条**。必须与上面那两个配置键同进同出：只给键不给贡献，
             * 模型手里就少一件工具，而**一处都不报错**。
             *
             * 这里不再判一次"配没配"：插件那一侧拿不到配置就返回空表，两处判定必然漂移。
             */
            imageUnderstandingToolExtension(),
            imageGenerationToolExtension(),
            /*
             * 知识库那几件。**必须与上面那个配置键、以及下面那一组标志同进同出**：
             * 少工具，模型读着一段教它维护知识库的说明却一件都调不了，而且不响；
             * 少标志，`assemblePrompt` 对 `when: …` 抛 `UNKNOWN_FLAG`——那一节的目录在
             * `openWorkspace` 那一刻是无条件加进 `promptDirs` 的。
             */
            wikiToolExtension(wiki),
            /*
             * 定时任务四件。**与下面那格标志同进同出，且那一格就是从这一行推出来的**
             * （`automationWiringOf`）——两样各写一遍的失败形态写在那个函数上。
             */
            ...automation.tools,
          ]),
      /*
       * **内核级插件排在最后**：它们与 core 同权限，但排序是一句关于"谁先占住这个
       * 名字"的话——把三方贡献排在内置之前，一个装了插件的机器上 `Bash` 可以被
       * 悄悄换掉，而工具表里看不出任何异样。
       *
       * 这一行就是这条链的落点：`bootKernelPlugins` 从前在各包的 `src` 下只命中
       * core 自己，于是放进 `<home>/plugins/` 的包没有任何宿主会加载它。
       */
      ...pluginTools,
      ...catalog.toolExtensions,
    ],
    /*
     * **派生运行那一层的三条**。顺序逐字照搬 core 从前那份 `BUILTIN_AGENT_EXTENSIONS`
     * （收孤儿 → 子代理面 → 成员名册）。
     *
     * 命令行不给成员名册的池子（`TEAM_CONFIG_KEY` 里没有 `members`），因此第三条这次
     * 整块不装——与搬家之前一字不差：本包从来没有过 `members`。
     */
    agentExtensions: agentExtensionsWithCatalog(catalog),
    runInterceptors: catalog.runInterceptors,
    /*
     * 能力块自己的装配配置。core 一个键都不认识，只负责原样带到它该到的地方。
     *
     * **`CONTEXT_CONFIG_KEY` 跟着窗口走**（形状与理由见上面 `extensions` 里那一段）：
     * 配了 `TOPOS_MODEL_CONTEXT_WINDOW` 就装临近提醒，没配就整块不装。
     * "本包不猜一个上限"那条裁决没有变——变的只是"配了的时候也当没配"。
     *
     * **也没有 `TEAM_ADMIN_CONFIG_KEY`**：会话选择存哪是宿主的事，而命令行一次性
     * 跑完就退，没有"下一轮"可言。同样与搬家之前一字不差。
     */
    extensions,
    promptContext: {
      flags: promptFlagsOf({
        pluginPromptFlags,
        extensions,
        work,
        workflow,
        automation: automation.promptFlag,
      }),
      /**
       * 团章三样 + 专家清单 + 技能清单。**核心闭集里已经没有它们了**，
       * 重名闸保证不会被兜底值压掉。
       */
      vars: {
        ...subagentPromptVars(experts.count),
        ...teamPromptVarsOf({ extensions }),
        ...skillPromptVars(skillNames),
      },
    },
  };
}

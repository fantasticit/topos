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
 * `promptContext` 这四个键**各只由本文件的一个函数产出**，合并发生在函数体内，
 * 一眼看得全。
 */
import { randomUUID } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';

import {
  expertDefinitionsOf,
  expertsWithPlugins,
  embeddingProviderFor,
  imageDescriberFor,
  imageGeneratorFor,
  promptCompletionFor,
  resolveWithinWorkspace,
  type AgentConfig,
  type AgentDefinition,
  type ExpertSource,
  type GeneratedImageBytes,
  type ImageDescribeCall,
  type ImageGenerateCall,
  type InputResponder,
  type LoadedExpertPackage,
  type WorkspaceContext,
} from '@topos/core';
import {
  APP_THEME_CONFIG_KEY,
  MAX_HERO_BYTES,
  appThemeToolExtension,
  type AppThemeConfig,
  type HeroSource,
} from '@topos/plugin-app-theme';
import {
  ARTIFACT_CONFIG_KEY,
  artifactPromptFlags,
  artifactToolExtension,
} from '@topos/plugin-artifact';
import {
  CONTEXT_CONFIG_KEY,
  CONTEXT_PROMPT_FLAG,
  blobReadToolExtension,
} from '@topos/plugin-context';
import {
  MEMORY_CONFIG_KEY,
  MEMORY_EMBEDDING_MODEL_SLOT,
  MEMORY_ORGANIZER_MODEL_SLOT,
  MEMORY_ORGANIZER_PROMPT_FILE,
  MEMORY_PROMPT_FLAG,
  createMemoryOrganizer,
  memoryToolExtension,
  type EmbeddingProvider,
  type MemoryConfig,
  type MemoryOrganizer,
} from '@topos/plugin-memory';
import {
  SKILL_CONFIG_KEY,
  skillPromptFlags,
  skillPromptVars,
  skillToolExtension,
  skillsFollowingSummon,
  workspaceSkillSource,
  type SkillSource,
} from '@topos/plugin-skill';
import {
  SUBAGENT_CONFIG_KEY,
  subagentAgentExtension,
  subagentPromptFlags,
  subagentPromptVars,
} from '@topos/plugin-subagent';
import {
  TEAM_ADMIN_CONFIG_KEY,
  TEAM_CONFIG_KEY,
  assertTeamMembersExist,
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

import { memoryFor } from './memory-persistence.js';
import {
  APPROVAL_PROMPT_FLAG,
  WORK_CONFIG_KEY,
  WORK_PROMPT_FLAG,
  workAgentExtension,
  workStoreFor,
  workToolExtension,
  type WorkConfig,
  type WorkExecutorRegistry,
} from '@topos/plugin-work';
import {
  IMAGE_GENERATION_CONFIG_KEY,
  IMAGE_GENERATION_MODEL_SLOT,
  imageGenerationToolExtension,
} from '@topos/plugin-image-generation';
import {
  IMAGE_UNDERSTANDING_CONFIG_KEY,
  IMAGE_UNDERSTANDING_MODEL_SLOT,
  imageUnderstandingToolExtension,
  mediaTypeOf,
} from '@topos/plugin-image-understanding';
import { WORKFLOW_PROMPT_FLAG, workflowToolExtension } from '@topos/plugin-workflow';
import { createNodeWorkflowSource } from '@topos/plugin-workflow/node';

import { auxiliaryModelTransport } from './auxiliary-model-transport.js';
import { readDisabledCapabilities } from './capability-state.js';
import { contextConfigOf } from './context-config.js';
import { derivedWritableRootsOf, HOST_ARTIFACT_CONFIG } from './derived-writable-roots.js';
import { readDesktopConfig, writeDesktopConfig } from './desktop-config.js';
import { readModelDoc } from './model-doc.js';
import {
  kernelExpertPackagesOf,
  kernelPluginExpertsOf,
  kernelPluginPromptFlagsOf,
  kernelPluginToolsOf,
} from './kernel-plugins.js';
import { expertSkillContributionsOf } from './expert-package-skills.js';
import { HostError } from './errors.js';
import { capabilityEnabledSet, type ToposHost } from './host.js';
import { readSessionSummon, writeSessionSummon, type SummonRef } from './session-team.js';
import { assertSummonCapable, summonedPackageOf } from './summon.js';
import { teamNotFoundMessage, teamSourceOf } from './team-source.js';
import type { ModelProfile } from './types.js';
import { workRuntimeFor, type WorkRuntimeInput } from './work-runtime.js';
import type { WorkRuntime } from './work-executors.js';
import { createMemoryProposalWorkRuntime, withMemoryProposalRecovery } from './memory-work.js';

/**
 * 本宿主的缺省轮数预算。
 *
 * 与命令行同一个数、同一条理由：`@topos/core` 的 20 是**库的**保守缺省，
 * 而一步 = 一次模型请求加上它发起的工具调用，二十步跑不完一件真活——
 * 读几个文件、拆几个工作项、派一个子代理再收回结论，二十步就到顶，
 * 随后运行以「达到最大轮数」终止，未完成的工作停在原地。
 *
 * 桌面这边尤其要大：用户看到的是一个卡在半截的回答，而界面上没有任何东西
 * 告诉他"是被预算掐断的"。真正的刹车是失败预算与用户按下的中止。
 */
export const DEFAULT_TURN_BUDGET = 3000;

/**
 * 窗口不知道时的**保守假定值**（token）。
 *
 * ## 为什么必须有这么一个数
 *
 * 从前没填窗口就整块不装。规矩本身没错（见下），但它推出来的默认是错的：**绝大多数
 * 用户只填端点、密钥、模型名**——界面上那一格是空的，命令行那边压根没有它。于是
 * 绝大多数装机上这一整块从来没跑过：没有压缩、没有提醒、没有任何信号，长会话一路
 * 撞到端点拒收为止。用户实测报的「core 里面的 context 没有被接入」，根子就是这一条。
 * 「开箱即用」在这里的含义很具体：不配任何东西也得说得出一句"快满了"。
 *
 * ## 为什么从 128K 抬到 1M
 *
 * **这一栏原来的论证是「猜低比猜高安全」，那条判据在今天不成立了**，理由不是它算错，
 * 是它默认的那个世界变了：当时 128K 取的是「托管兼容端点的下界」，而现在主流一档
 * 已经是 200K–1M（本仓自己的开发就跑在 1M 上）。
 *
 * 一个 128K 的假定值放在一台 1M 的模型上，**提醒会在真实用量走到 13% 时就响**。
 * 而"提醒来得早"的代价并不像原来写的那样只是"早一点"——**一条在 13% 就响、且每次
 * 都响的提醒，会把用户训练成无视它**，那比没有提醒更彻底地毁掉这块功能：真正快满的
 * 那一次，他也不会看。
 *
 * ## 猜高的代价，如实写在这里
 *
 * 端点真的只有 128K（DeepSeek、Qwen 一档）或几千（Ollama 的 `num_ctx` 缺省）时，
 * **这条提醒会来得太晚或根本不来**——退回这块功能存在之前的状态：一路撞到端点拒收。
 * 这是一次明知的取舍，不是疏漏。
 *
 * 它之所以可接受，是因为**这个数永远不驱动压缩**（见下面 `mode` 那一行：`assumed`
 * 一档恒 `notify`）。猜高只会少一条警告，不会让任何人的真实对话被照着一个假数折叠。
 * 两种错的方向在这一点上不对称，而不对称的那一侧决定了该往哪边猜。
 *
 * **正解始终是把窗口填进模型档案**（设置 → 模型 → 上下文窗口），填了就走
 * `limitSource: 'configured'`，这个数一次都不会被用到。
 */
export { ASSUMED_CONTEXT_WINDOW, contextConfigOf } from './context-config.js';

/**
 * 上下文管理装不装、怎么装。**现在总是装**，分岔在上限是谁给的。
 *
 * ## 上限只有一个可靠来源，但"没有可靠来源"不等于"什么都不做"
 *
 * 不内置「模型名 → 上限」表这条裁决没有变，它守的东西是真的：那种表换模型时会静默
 * 过期，而过期的上限比没有上限更危险——照着一个早就不对的数去压缩，压掉的是真内容。
 * 兼容端点也不告知窗口大小。
 *
 * 变的是从这条裁决推出来的默认。**危险的从来不是"猜"，是"把猜的当事实用"**，
 * 而那件事有两个面，这里逐个堵：
 *
 *  1. **猜出来的数只驱动提醒，绝不驱动压缩**（`mode: 'notify'`，且这一档压过
 *     用户在设置里那个开关）。提醒读错上限的代价是一条早来或晚来的警告；压缩读错
 *     上限的代价是用户的真实对话被不可逆地折叠。两者不对称到不需要犹豫。
 *  2. **那个数自己说得出自己是猜的**（`limitSource: 'assumed'`）。插件据它在提醒
 *     旁边补一条留痕（`topos.context.limit-assumed`）。一个不带出处的具体数字比
 *     没有数字更坏：它自带可信度，而用户会拿它做减法算余量。
 *
 * ## 非正整数按"没填"处理，而不是照单全收
 *
 * `config.json` 是用户手改得到的（还与命令行共用同一份）。插件那边对非正整数是
 * **装配期 `RangeError`**：不挡在这里，一个手滑的 `0` 会让此后每一次运行都以一条
 * 与上下文毫不相干的异常终止，而界面上只看到"运行失败"。
 *
 * ## 知道上限时 `mode` 的缺省是 `auto`：**上限知道了就压**
 *
 * 这一档从前藏在环境变量 `TOPOS_CONTEXT_AUTO_COMPACT` 后面，而且**不拨即关**。
 * 桌面客户端的用户不会去设环境变量，于是它等于永远关着：压力一直在检测、检测到了
 * 却什么都不做，撞上限就是撞上限——功能看着有，其实没有。
 *
 * 当初把它默认关掉的顾虑是真的（压缩**改写模型看到的历史**），但那条顾虑的解法不是
 * "藏在一个谁都不会配的变量后面"。它由两件事扛：压缩发生时转录里有一条
 * `topos.context.compacted` 说得出来，以及桌面配置里那一格随时关得掉
 * （`desktop.remember-auto-compact`）。
 */
/**
 * 本次运行装哪些可选能力。**与命令行是同一套判断**，逐条同义。
 *
 * `@topos/core` 每块都是显式开关，不拨即整块不装，而不装的后果没有任何现象——
 * 模型的工具表里少一整批东西，它不报错，只会如实回答"我做不到"。桌面客户端
 * 那边看上去一切正常，用户只会觉得这个 agent 很弱。
 *
 * 依赖关系只在这里表达一次：流程要落成工作项子树，因此关掉工作项就一并关掉流程。
 * 团队要一份**真的定义**（点名且工作区里读得出来），点名了却找不到就如实抛错——
 * 静默退回单人会话会让用户以为自己在带队，而黑板上一个字都不会有。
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
 * 合并发生在这个函数体内，一眼看得全。上下文那一份也必须从这里出去，
 * 因此 `contextConfigOf` 交出来的是一段 `extensions` 片段而不是一个独立的键。
 *
 * ## 三条纪律，各自的失败形态
 *
 *  1. **工具走 `toolExtensions` 而不是 `extraTools`**：前者在**装配之后**才求值，
 *     因此拿得到这次装配真正在用的那一份 `WorkStore` / `RunContext`。走 `extraTools`
 *     的话插件只能另造一份存储，于是流程落下的子树发不出 `work.delta`。
 *  2. **标志必须无条件声明**（值可以是假）：目录在 `HOST_PROMPT_DIRS` 里无条件加了，
 *     而 `when` 引用未声明的标志是**抛错**不是当假——整份系统提示词当场装不出来。
 *  3. **标志条件与工具那一侧逐字同义**：一个"提示词说你有流程、工具表里却没有"
 *     的组合，模型会照着说明去调一个不存在的工具。
 */
interface WiringInput {
  readonly host: ToposHost;
  readonly workspace: WorkspaceContext;
  readonly profile: ModelProfile;
  readonly sessionId: string;
  /** `assignee` → 执行体。派给成员或后台作业的项靠它才真的跑起来。 */
  readonly executors: WorkExecutorRegistry;
  /**
   * 宿主的提问应答通道。**外观那几件工具没有它就不该注册**（与 `skill_install`
   * 同规矩）——装上等于给模型一条「问了必然没人答」的路。
   */
  readonly ask: InputResponder;
  /** 本次运行的中止信号。递给那一问，用户还没答就被中止时它才收得回来。 */
  readonly signal: AbortSignal;
}

/** 这一轮开了哪几块，以及带着哪个团队。**判据只此一处**，三个产出都读它。 */
interface WiringFacts {
  readonly work: boolean;
  readonly workflow: boolean;
  readonly subagent: boolean;
  readonly team: TeamRuntimeConfig | undefined;
  /**
   * 团队这一块装不装。**与 `team` 分开是必需的**：管理面要在"还没有团队"的时候
   * 就在，因此它不能拿 `team === undefined` 当判据——那样模型永远召集不了第一个团队。
   */
  readonly teamAdmin: boolean;
  /**
   * 识图那一次外发。**这一块没被指派模型档案就是 `undefined`**，整块不装。
   *
   * **与下面那一格是两回事**，不是同一个端口的两半：能识图的模型一般也能生图不成立，
   * 而且识图只读、生图会写盘。它们从前同住一个 `vision` 字段，于是插件页上只有一行
   * 「图像理解与生成」，一个只配了看图的用户看到「已启用」而生图工具不在模型手里。
   */
  readonly imageUnderstanding: ((input: ImageDescribeCall) => Promise<string>) | undefined;
  /** 生图那一次外发。判据与上面那格逐条同构，读的是**另一个绑定键**。 */
  readonly imageGeneration:
    ((input: ImageGenerateCall) => Promise<GeneratedImageBytes>) | undefined;
  readonly memoryEmbedding: EmbeddingProvider | undefined;
  readonly memoryOrganizer: MemoryOrganizer | undefined;
  /**
   * 桌面外观这一块装不装。
   *
   * **它进了 `CAPABILITY_BLOCKS`**，与图像那两块一样。理由写在那张表上：
   * 外观在本轮之前**只有一个环境变量**
   * （`TOPOS_DESKTOP_THEME`），也就是说桌面客户端的用户事实上关不掉它——他不会去
   * 设环境变量。`capabilityStatesOf` 的优先级（钉死 > 环境变量 > 用户偏好 > 缺省开）
   * 正是为这种「部署方拨过就锁死、没拨过用户说了算」设计的，界面上还说得出 `lockedBy`。
   */
  readonly appTheme: boolean;
  /**
   * 知识库这一块的装配配置。**这一块关着就是 `undefined`，整块不装。**
   *
   * 是一份配置而不是一个布尔，因为它还要带一格事实过去：**图像理解那一块开没开**。
   * `CAPABILITY_BLOCKS` 是本宿主侧的表，那个包读不到它；不告知的后果不是崩溃，
   * 是 `wiki_ingest` 收到一张图时**说不出实话**——它只能沉默地把文件存下来，
   * 而用户以为内容已经被读过了。
   */
  readonly wiki: WikiConfig | undefined;
  /**
   * 这一次装配面对的那批专家：**工作区 > 用户级 > 包自带 > 内核插件**。
   *
   * 前三层是 core 在 `openWorkspaceContext` 里叠好的（`workspace.experts`），插件那一层
   * 由本文件叠在最下面。放在 facts 上是因为**有三个消费者**：团队拿它校验成员、
   * 子代理拿它当来源、那一节提示词拿它算清单。三处各叠一遍必然漂移，而漂移的现象是
   * "清单里有、`subagent_start` 取不到"——那不报错。
   *
   * **顺序与撞车的处置在 core 的 `composition/plugin-experts.ts`**，两个组合根共用一份。
   */
  readonly experts: ExpertSource;
  /**
   * **这次交给派生运行（团队成员 / 子代理）的全部额外可写根**，绝对路径，且目录已经建好。
   *
   * 装配时算一次、两处共用（见 {@link ensureDerivedWritableRoots}）：各算各的那天，
   * 成员与子代理会拿到不同的落点，而不一致没有任何一处会报错。
   */
  readonly derivedWritableRoots: readonly string[] | undefined;
  /**
   * 这一次装配面对的那批**技能**：常规三层，加上**被召唤的那一位**自带的那些
   * （`topos-expert-market` 第 5 步）。
   *
   * 放在 facts 上是因为有两个消费者，而它们必须是同一份：`Skill` 那件工具按它取
   * 正文，`{{skillCatalog}}` 那一节按它算清单。两处各拼一遍的现象是「清单里有、
   * `Skill` 取不到」——那不报错。
   *
   * **没召唤时它逐字就是 `workspaceSkillSource(workspace)` 那个对象**
   * （`skillsFollowingSummon` 原样返回入参），因此一台没装专家包的机器上，
   * 这条改动一个字节的行为都没变。
   */
  readonly skills: SkillSource;
  /**
   * 专家包带来的那些**正文**，按专家名索引（`agents/<name>.md` 的整篇）。
   *
   * 与 `experts` 分开是因为它们进的是 `AgentConfig` 上完全不同的两处：那一份答
   * 「以什么身份去干」（工具面 / 模式 / 档位），这一份答「它是谁、它怎么干活」，
   * 而后者**进不了 `ExpertConfig`**——core 的 `expert/types.ts` 那条：配置是数据不是
   * 代码。少了它，派出去的专家用的仍是这个宿主的人格（`05-persona.md` 那节），
   * 而**没有任何一处会报错**。
   */
  readonly expertDefinitions: ReadonlyMap<string, AgentDefinition>;
  /**
   * **被召唤那一位的正文**（`topos-expert-market` D4 / 第 8 步）。
   *
   * 它进的是 `AgentConfig.expert.definition`，最终由 core 的 `overridesOf` →
   * `personaOverrideOf` → `applySectionOverrides` 把 `persona` 那一节**整个换掉**。
   *
   * 与 `expertDefinitions` 分开不是形式：那一张表答的是「模型派 X 出去时 X 是谁」，
   * 按名字查；这一份答的是「**这一段对话**是谁在说话」，按会话状态查。两条路的供给
   * 方不同——打通子代理那一轮并没有顺带打通召唤，因为那个会话字段当时只有一种取值。
   *
   * 没召唤时是 `undefined`，那一轮的提示词与这条改动之前逐字相同。
   */
  readonly persona?: AgentDefinition | undefined;
}

/**
 * 这一轮带着谁，以及那个人是不是一个**专家包**。
 *
 * 两问一次答完，因为它们必须看同一份包清单：分两次问的话，「技能跟着谁走」与
 * 「人格换成谁」会各查一遍，而两次之间插进一轮插件重载就能让它们分岔。
 */
interface SummonFacts {
  readonly ref: SummonRef | undefined;
  readonly persona: AgentDefinition | undefined;
}

async function wiringFactsOf(input: WiringInput): Promise<WiringFacts> {
  /*
   * **这一轮开了哪几块，只问一处**（`host-capabilities.ts`）。
   *
   * 从前这里逐条 `capabilityEnabled(env, ...)`，并在旁边手写一句
   * `workflow: work && ...` 表达依赖。那一句是全仓唯一表达这条依赖的地方，
   * 而界面上多出一个开关之后它就必须再写一遍——**同一件事两份实现然后漂移**，
   * 正是本仓反复吃亏的形态。现在依赖写在 `CAPABILITY_BLOCKS.requires` 里，
   * 级联由解析器算，本文件只读结论。
   *
   * 用户偏好从盘上读（`capabilities/disabled.json`）：**这是「下次运行生效」
   * 落地的那一行**——每次装配读一次，本轮的工具表在 `createAgent` 那一刻定死，
   * 中途改盘上的偏好影响不到已经在跑的这一轮。
   */
  const enabled = capabilityEnabledSet({
    env: input.host.env,
    disabled: await readDisabledCapabilities(input.host.process.docs),
  });
  /*
   * **插件贡献的专家叠在这里，一次**。这一行就是「插件的专家真能被召唤」的落点：
   * 收集面收下来的东西若不叠进这条链，插件页上照样有它、卡片上照样念它的名字，
   * 而模型手上一个都没有。
   *
   * 它与 `kernelPluginToolsOf` 走同一轮装配（同一个承诺），因此不多一次 `import()`、
   * 也不多问一次授信。
   */
  const experts = expertsWithPlugins(
    input.workspace.experts,
    await kernelPluginExpertsOf(input.host),
  );
  /*
   * **专家包与它们的正文只取一次**：`kernelExpertPackagesOf` 与上面那两问走同一个
   * 承诺，因此这里不会多起一遍 `import()`、也不会多问一次授信。
   */
  const packages = await kernelExpertPackagesOf(input.host);
  const summon = await summonOf(input, packages);
  /*
   * **带着一个专家团、而派活那一块关着时，这一轮不跑。**
   *
   * 闸在 `summon.select` 上已经有一道，但那道只管「召唤那一刻」——先召唤、后去插件页
   * 关掉，同一个洞换个时序又开：会话里躺着团队引用，下面这行 `enabled.has('team')`
   * 判否，于是**主理人正文照样装进提示词、团队运行时却是 `undefined`**，模型读着
   * 一份派不动人的团章跑完一整轮，只在正文里道个歉（用户实测到的正是这一句）。
   *
   * 放在这里而不是 `teamRuntimeOf` 里面：那个函数只在这一块**开着**时才被调，
   * 闸放进去永远不会响——这一行就是第一版写错的地方。
   */
  await assertSummonCapable(input.host, summon.ref);
  /*
   * **图像那两块的外发算在这里，一次**，而不是在下面的对象字面量里展开一句
   * `...(await imagePortsOf(...))`。理由是知识库那一块要读其中一格：那两处若各问
   * 一遍，同一轮装配里会出现两份可能不一致的答案，而不一致没有任何一处会报错。
   */
  const models = await modelPortsOf(input, enabled);
  /*
   * **同一次装配算一次**，子代理与团队成员共用这一份：各算各的那天，两种派生运行会拿到
   * 不同的落点，而不一致没有任何一处会报错。也因此它要在 `return` 之前算好——对象字面量
   * 里引用不到自己的字段，而 `teamRuntimeOf` 就在那个字面量里。
   *
   * **没人要派出去就不算**：这个函数会建目录，而一次既不派成员也不派子代理的运行凭空
   * 多出 `out/` 与 `drafts/` 两个空目录，是一件对着用户的工作区说不清的事。
   *
   * **判据贴着两个消费者，而不是按能力开关判**：子代理那格键在 `enabled.has('subagent')`
   * 上，团队那格要求「这次召唤的就是一支团队」（`teamRuntimeOf` 第一行）。按
   * `enabled.has('team')` 判的话，"团队这块开着、这次根本没召唤团队"的运行仍然会白建
   * 两个目录，而那正是这一条要避免的事。
   *
   * **它仍然不是逐字相等**，如实记着：团队那格真正的门槛还多两道（能力块装着、且团章
   * 真的读得出来）。第一道由上面的 `assertSummonCapable` 提前抛掉、够不到；第二道漏下来
   * 的后果只是"召唤了一支读不出团章的团"时白建两个空目录。够不着的那道与只多两个空
   * 目录的那道，都不值得把这一行写成三段判断。
   *
   * **不给就是 `undefined` 而不是空表**，理由只有一条：**与命令行那侧同一个形状**。
   * 不是因为下游分得开——`resolveSandboxPolicy` 对入参 `undefined` 与 `[]` 产出的策略
   * 对象逐字节相同（`policy.ts` 里那句"空表与不声明不是一回事"说的是它的**输出**，
   * 不是入参）。同一件事在两个组合根上写成两种形状，才是下一次分叉的入口。
   */
  const derivesRuns = enabled.has('subagent') || summon.ref?.kind === 'team';
  const derivedWritableRoots = derivesRuns
    ? await derivedWritableRootsOf(input.host.process.homedir, input.workspace.scope.root)
    : undefined;
  return {
    experts,
    derivedWritableRoots,
    expertDefinitions: expertDefinitionsOf(packages),
    ...(summon.persona === undefined ? {} : { persona: summon.persona }),
    /*
     * **自带技能跟着主人走**（第 5 步）。
     *
     * 递下去的是**包 id**（`summon.ref.id`），不是团队名——命名空间就是包 id
     * （`expert-package-skills.ts`），而这条链此前恒空转正是因为这里递的是团队名：
     * 两个名字空间，那个 filter 永远为空，32 份自带技能正文一条都进不了模型。
     * **它空转时不报错**，所以判据只能落在模型收到的那份清单上（`summon-wire.test.ts`）。
     *
     * 没召唤 / 召唤的那位不带技能时，`skillsFollowingSummon` **原样返回**入参那个
     * 来源：这台机器上的行为与这条改动之前逐字相同。
     */
    skills: skillsFollowingSummon(
      workspaceSkillSource(input.workspace),
      expertSkillContributionsOf(packages),
      summon.ref?.id,
    ),
    work: enabled.has('work'),
    workflow: enabled.has('workflow'),
    subagent: enabled.has('subagent'),
    /*
     * 团队还多三层：块开着、这次会话真的点了名、**且点的是一个团队**。关掉这一块时
     * 连管理面（`team_create` / `expert_create`）也不装——只关黑板、留着管理面的话，
     * 用户会得到一个"召集得出团队、但它一个字都写不进黑板"的组合。
     *
     * **召唤了一位专家时这里必然是 `undefined`**，而那不是一次判断：那个会话字段
     * 只有一个位置（`session-team.ts`），`teamRefOf` 拿不到团队引用就没有团队。
     */
    team: enabled.has('team')
      ? await teamRuntimeOf(input, summon, experts, derivedWritableRoots)
      : undefined,
    teamAdmin: enabled.has('team'),
    /*
     * 两块图像能力的凭据与端点来自**用户在「插件」页上为各自指派的那个模型档案**
     * （`config.json` 的 `models.bindings`，两个宿主共读同一份）。外发由 core 造，
     * 因为命令行那边要的是逐字相同的一份——同一件事两份实现然后漂移，是本仓反复吃亏
     * 的形态。**两块各配各的**：能识图的模型一般也能生图不成立，指派了哪一块就装
     * 哪一件工具。
     *
     * **绑定键从插件包引，不抄字面量**：抄错一个字的后果是那一块安静地不装。
     *
     * **中止信号在这里闭进去**：工具面拿不到它（`ToolContext` 上没有），不给的后果是
     * 用户按下停止之后，一次生图仍要跑完几十秒。
     *
     * **每次装配读一次**，与能力块那份盘上偏好同一条纪律：本轮的工具表在
     * `createAgent` 那一刻定死，用户中途换档案影响的是下一轮。
     *
     * **每一块还多一道能力块开关。** 两个开关的分工在能力块表上写着：这一道答
     * "许不许用"，模型指派那一格答"用哪个模型"。关掉即整块不装——外发造出来也没人接。
     */
    ...models,
    appTheme: enabled.has('app-theme'),
    /*
     * **知识库**。这一块关着即 `undefined`，整块不装（配置、工具、标志三样一起没）。
     *
     * 那格事实取的是**外发在不在**，不是「图像理解那一块的开关拨到了哪」：一台开着
     * 那一块、却没给它指派模型档案的机器上，`image_describe` 同样不在模型手里
     * （见 `imagePortsOf` 的两道判定）。知识库要如实回答的是「这张图读得了吗」，
     * 而那个问题的答案就是这一格。写成 `enabled.has('image-understanding')` 会让
     * `wiki_ingest` 在只拨了开关、没配模型的机器上说一句假话。
     */
    wiki: enabled.has('wiki')
      ? { imageUnderstanding: models.imageUnderstanding !== undefined }
      : undefined,
  };
}

/**
 * 四个可选模型端口。**读一次模型档案，答四个独立的问题。**
 *
 * 抽成一个函数而不是在 `factsOf` 里写两行，是因为**那份文档只该读一次**：读两次的话，
 * 四块能力可能落在同一轮装配里的不同快照上——而那种不一致没有任何一处会报错。
 *
 * 图像两块要过两道判定，缺一不可：
 *
 *  1. **能力块开着吗**（用户在「插件」页拨的那一下）；
 *  2. **指派过模型档案吗**（同一张卡片上那个下拉）。
 *
 * 两道都过才有那件工具。它们在界面上分得开：前者答"许不许用"，后者答"用哪个模型"，
 * 后者没过时能力卡片上明写「还差哪一步」（`needsConfig`）。记忆向量化只看可选绑定，
 * 缺席时退回本地词法检索；候选整理还必须同时打开桌面候选开关，且后台工作项能力可用。
 */
async function modelPortsOf(
  input: WiringInput,
  enabled: ReadonlySet<string>,
): Promise<{
  readonly imageUnderstanding: ((input: ImageDescribeCall) => Promise<string>) | undefined;
  readonly imageGeneration:
    ((input: ImageGenerateCall) => Promise<GeneratedImageBytes>) | undefined;
  readonly memoryEmbedding: EmbeddingProvider | undefined;
  readonly memoryOrganizer: MemoryOrganizer | undefined;
}> {
  const doc = await readModelDoc(input.host.process.docs);
  const transport = { ...(input.signal === undefined ? {} : { signal: input.signal }) };
  const complete = enabled.has('memory')
    ? promptCompletionFor(doc, MEMORY_ORGANIZER_MODEL_SLOT.key, auxiliaryModelTransport)
    : undefined;
  return {
    imageUnderstanding: enabled.has('image-understanding')
      ? imageDescriberFor(doc, IMAGE_UNDERSTANDING_MODEL_SLOT.key, transport)
      : undefined,
    imageGeneration: enabled.has('image-generation')
      ? imageGeneratorFor(doc, IMAGE_GENERATION_MODEL_SLOT.key, transport)
      : undefined,
    memoryEmbedding: enabled.has('memory')
      ? embeddingProviderFor(
          doc,
          MEMORY_EMBEDDING_MODEL_SLOT.key,
          auxiliaryModelTransport,
          transport,
        )
      : undefined,
    memoryOrganizer:
      complete === undefined || readDesktopConfig(input.host.process.home).memoryProposals !== true
        ? undefined
        : createMemoryOrganizer({
            instructions: await readFile(MEMORY_ORGANIZER_PROMPT_FILE, 'utf8'),
            // 候选整理是持久后台工作，必须活过产生它的 RunContext 收尾。
            complete,
          }),
  };
}

/**
 * 主题那一块要的四样：数据根、应答通道、外观偏好的读写、广播。
 *
 * **外观偏好走端口而不是让插件自己读 `config.json`**：那份文件里还躺着用户名、
 * 上次选中的工作区、要不要自动压缩——主题插件一个都不该认识。端口这一侧的 `write`
 * 是**合并**的（`writeDesktopConfig` 自己就是），于是一次换肤不会把用户调过的字号
 * 悄悄抹回缺省，而那正是「主题与排版正交」唯一会被破坏的方式。
 */
function appThemeConfig(input: WiringInput): AppThemeConfig {
  const { host } = input;
  return {
    home: host.process.home,
    ask: input.ask,
    signal: input.signal,
    appearance: {
      read: () => readDesktopConfig(host.process.home).appearance ?? {},
      write: (patch) => {
        writeDesktopConfig(host.process.home, { appearance: patch });
      },
    },
    /**
     * 外观真的变了。**界面当场跟着变的唯一出口**——不发这一下，用户得重启客户端
     * 才看得见模型改了什么，而在那之前屏幕上没有任何东西说「改成功了」。
     *
     * 这一行同时是那两条「主题为什么不能做成插件」的理由里第二条的坟墓：
     * 插件发不了进程内广播这件事，在能力块与 core 同进程之后就只是**组合根递一个
     * 回调**而已。
     */
    onApplied: () => {
      host.emitDesktop('appearance');
    },
    hero: heroSourceOf(input),
  };
}

/**
 * 把模型给的那条壁纸引用变成字节。
 *
 * **边界判定走 `resolveWithinWorkspace`——全仓唯一那一处**（先 realpath 再词法规范化，
 * 软链越不了狱）。在这里另写一句 `path.resolve` + `startsWith` 就是那条被反复消灭的
 * 形态：视觉那个包从子进程搬进来时干掉的正是它自己那一份。
 *
 * 媒体类型**以内容为准**（`mediaTypeOf` 按魔数认），不以扩展名为准：一个叫 `.png`
 * 而其实是 WebP 的文件，写进主题目录之后前端拼出来的 data URL 会声明错的类型，
 * 而现象是「壁纸就是不显示」。
 */
function heroSourceOf(input: WiringInput): HeroSource {
  const root = input.workspace.scope.root;
  const resolver = input.host.process.pathResolver;
  return async (ref: string) => {
    // 越界这件事**要抛**：插件那一侧会把它翻成一句说得清的拒绝，
    // 而回 `undefined` 得到的是「读不到那张图」——与「你不许读那儿」不是一回事。
    const at = resolveWithinWorkspace(root, ref, resolver);
    /*
     * **先看大小再读**：这张图要整份进内存、再 base64、再经一次 JSON-RPC 应答。
     * 直接 `readFile` 一个几百 MB 的文件，症状是 sidecar 吃满内存然后被系统杀掉，
     * 而界面上只看到「连接断了」。
     */
    const info = await stat(at);
    if (info.size > MAX_HERO_BYTES) {
      throw new Error(
        `${ref} 有 ${String(info.size)} 字节，超过壁纸上限 ${String(MAX_HERO_BYTES)}：换一张小的。`,
      );
    }
    let bytes: Buffer;
    try {
      bytes = await readFile(at);
    } catch {
      return undefined;
    }
    const mediaType = mediaTypeOf(bytes);
    return mediaType === undefined ? undefined : { bytes, mediaType };
  };
}

/** 配置口袋：**每个能力块一个键**，键名一律由各包导出，这里不抄字面量。 */
function extensionsOf(
  input: WiringInput,
  facts: WiringFacts,
  memory: MemoryConfig,
): Record<string, unknown> {
  const { host, workspace, sessionId } = input;
  /*
   * **团队要往工作项面加两样**（那一支执行者 + 那一道闸），而它们必须写在工作项那个
   * 键里——`WorkConfig` 是工作项那一块的形状，团队只是往里塞它那一份贡献。
   * 两样一起给、由 `teamWorkContribution` 一处产出：只配了其中一样的部署会得到一棵
   * **判不出归属**的树（见那个函数的注释）。
   */
  const workConfig: WorkConfig = {
    lifecycleId: host.lifecycleId,
    executors: input.executors,
    ...(facts.team === undefined ? {} : teamWorkContribution(facts.team)),
  };
  return {
    ...(facts.work ? { [WORK_CONFIG_KEY]: workConfig } : {}),
    ...(facts.subagent
      ? {
          [SUBAGENT_CONFIG_KEY]: {
            // **这次真正装上的那一份**（含插件贡献的），与下面那份清单同一个对象。
            experts: facts.experts,
            /*
             * **专家自己的那份正文递下去**（`topos-expert-market` 已知口子 ⑧）。
             *
             * 少这一行，一个专家包里的成员被派出去时用的仍是本宿主的
             * `05-persona.md`（「你是 Topos，用户的智能管家」），而它自己那几百行
             * 正文一个字都到不了模型——`agent-file.ts` / `personaOverrideOf` /
             * `AgentConfig.expert.definition` 整条链因此曾经产线零调用者。
             */
            definitions: facts.expertDefinitions,
            lifecycleId: host.lifecycleId,
            newId: () => randomUUID(),
            // 子代理吃同一份预算：它半路撞上限同样是"停在原地"，
            // 而父代理拿回的会是一份没做完却看着像结论的东西。
            maxTurns: DEFAULT_TURN_BUDGET,
            /*
             * **只读的子代理也要交得出产出**，与团队成员那一侧同一条裁决
             * （整段理由在 `ChildSessionStarterOptions.extraWritableRoots` 上）。
             * 目录名与下面 `teamRuntimeOf` 那一份**同源**，理由见那里。
             */
            extraWritableRoots: facts.derivedWritableRoots,
          },
        }
      : {}),
    ...(facts.team === undefined ? {} : { [TEAM_CONFIG_KEY]: facts.team }),
    /*
     * **管理面与团队身份分开给**：它要在"还没有团队"的时候就在，否则模型永远召集
     * 不了第一个团队——那正是用户实测撞上的那句「llm 说没有 team 这个专家」。
     *
     * `select` 只落会话状态，**下一轮生效**：本轮的工具表与团章在 `createAgent`
     * 那一刻就定死了，中途热插会让「模型可见即已记录」当场断掉。
     */
    ...(facts.teamAdmin
      ? {
          [TEAM_ADMIN_CONFIG_KEY]: {
            teams: teamSourceOf(workspace),
            /*
             * **这里只落状态，不另记一条留痕**（`summon-log.ts` 那条裁决）：
             * 那条 `extension` 事件回答的是「**用户**召唤了谁」，而 `team_start` 是
             * 模型自己的一次工具调用——它本来就以 `assistant.message` 的 `toolCalls`
             * 加 `tool.result` 落在同一条日志里，再记一条只会让同一件事有两处记载。
             */
            select: (name: string) =>
              writeSessionSummon(workspace, sessionId, { kind: 'team', id: name }),
          },
        }
      : {}),
    /*
     * **记忆没有开关**：桌面客户端的用户期待"上次说过的事这次还记得"，那是这个
     * 宿主的产品形态本身，不是一个可选项。
     */
    [MEMORY_CONFIG_KEY]: memory,
    /*
     * **交付面无条件装上**，与从前那个"缺省为真"的 `artifactTools` 逐字同义：
     * 桌面客户端的产出卡片、资料库面板与 `library.*` 那几条 RPC 全都建立在它上面，
     * 关掉它等于把这个宿主的一半界面变成空的。空配置即取插件自己的缺省（`out/`、
     * 缺省保留策略）——宿主不替它决定。
     *
     * **交的是那个共享常量而不是一个就地写的 `{}`**：`ensureDerivedWritableRoots` 要按同一份
     * 配置算出"派生运行能写哪儿"。各写一个字面量的那天，宿主给这里配了别的 `outputDir`，
     * 而那边仍按缺省算——派出去的成员拿着一件必然回 `path-outside-workspace` 的交付工具，
     * 同时一个谁也不用的目录被开成可写根。
     */
    [ARTIFACT_CONFIG_KEY]: HOST_ARTIFACT_CONFIG,
    /*
     * **技能无条件装上**，与它从前在 `DEFAULT_TOOL_NAMES` 里当第一项逐字同义。
     * 桌面客户端的「安装技能」界面、`skill.*` 那几条 RPC 与模型手里的 `Skill`
     * 说的是同一件事——关掉它等于让界面装得进技能、模型却看不见。
     * **来源显式给**（`facts.skills`）：常规三层之外还要带上被召唤那位自带的技能
     * （第 5 步）。不给的话插件会自建那三层，而那一份**看不见专家包**——现象是
     * 「召唤了他，清单里有他的技能，`Skill` 说没有这个技能」。
     */
    [SKILL_CONFIG_KEY]: { skills: facts.skills },
    /*
     * **图像那两块：给了外发才装**，而且**各给各的**。只配了图像理解的机器上就只有
     * `image_describe`。**不拿识图那个档案去顶生图**——那得到的是一件问了必然失败的
     * `image_generate`，而模型会反复重试直到把步数耗光（用户实测「十四次调用」那一回）。
     */
    ...(facts.imageUnderstanding === undefined
      ? {}
      : { [IMAGE_UNDERSTANDING_CONFIG_KEY]: { port: { describe: facts.imageUnderstanding } } }),
    ...(facts.imageGeneration === undefined
      ? {}
      : { [IMAGE_GENERATION_CONFIG_KEY]: { port: { generate: facts.imageGeneration } } }),
    /*
     * **桌面外观：这一块开着才装**。它此前是宿主的 `extraTools` 里两个互斥分支中的
     * 一个——而 `extraTools` 是一个字段，后写的把前一个整个盖掉，本文件真的为它栽过
     * 一次。现在它是 `@topos/plugin-app-theme` 的工具贡献，走 `toolExtensions`（数组）。
     */
    ...(facts.appTheme ? { [APP_THEME_CONFIG_KEY]: appThemeConfig(input) } : {}),
    /*
     * **知识库：这一块开着才装**，而这个键正是那一块的开关本身（那个包的文件头：
     * 不给即整块不装）。它同时是「图像理解开没开」这格事实唯一的传递路径——
     * 那个包读不到 `CAPABILITY_BLOCKS`。
     */
    ...(facts.wiki === undefined ? {} : { [WIKI_NAMESPACE]: facts.wiki }),
    ...contextConfigOf(host, input.profile),
  };
}

/** 提示词标志：**每一条都由拥有它的那个包翻译**，这里只负责并起来。 */
function promptFlagsOf(
  facts: WiringFacts,
  extensions: Record<string, unknown>,
  /**
   * 三方内核插件那一批：**每个真的装上了的插件一个**（`kernelPluginPromptFlagsOf`）。
   *
   * 它必须与那批插件的提示词目录同进同出——目录进了而标志没声明，`assemblePrompt`
   * 对 `when: plugin.<id>` 抛 `UNKNOWN_FLAG`，**整份系统提示词当场装不出来**，
   * 一个第三方目录就能把整次运行打死。反过来只有标志没有目录不响，但那一节永远不在。
   *
   * **排在最前面**：底下那几行是核心与随包能力块的，`plugin.` 前缀与它们的名字空间
   * 不相交，但顺序写下来的意思是"三方的压不掉自家的"。真撞上时 core 那一侧还有
   * `assertNoShadowedFlags` 兜着。
   */
  pluginFlags: Readonly<Record<string, boolean>>,
): Record<string, boolean> {
  return {
    ...pluginFlags,
    [WORKFLOW_PROMPT_FLAG]: facts.workflow,
    [MEMORY_PROMPT_FLAG]: true,
    ...subagentPromptFlags({ extensions }),
    ...teamPromptFlags({ extensions }),
    ...artifactPromptFlags({ extensions }),
    ...skillPromptFlags({ extensions }),
    /*
     * 知识库那一组。**无条件并进来，值可以是假**——那一节的目录在 `HOST_PROMPT_DIRS`
     * 里是无条件加的，而 `when` 引用一个未声明的标志是**抛错**不是当假。写成
     * `...(facts.wiki === undefined ? {} : …)` 正是把整次运行打死的那种改法：
     * 这一块一关，标志就没人声明了。
     *
     * **读的是 `extensions`，与别的块一字不差**（`artifactPromptFlags` / `skillPromptFlags`
     * 同形态），而不是把 `facts.wiki` 直接递进去——那个函数问的是"配置口袋里有没有
     * 这一块的键"，递一份 `WikiConfig` 进去它只会看到 `undefined` 的 `extensions`，
     * 于是**标志恒假**：目录在、工具在、那一节永远不渲染，而一个字都不报。
     */
    ...wikiPromptFlags({ extensions }),
    /*
     * **视觉与外观没有标志，因为它们没有提示词节。** 两个包只注册工具，
     * 「有什么可用」由模型自己从工具表里发现（见 `prompts.ts` 那张表末尾的说明）。
     */
    [WORK_PROMPT_FLAG]: facts.work,
    /*
     * 审批那一节跟着工作项走（它讲的是"需要审批的工作项怎么登记"），而它还要求
     * 这次部署真的有应答通道——桌面宿主两条都给。与 core 里那条
     * `work && (permission || ask)` 逐字同义。
     */
    [APPROVAL_PROMPT_FLAG]: facts.work,
    /*
     * **这一节讲的是"运行时会替你压缩历史"**，因此判据是"这次装没装自动压缩"，
     * 不是"装没装这个插件"。`notify` 那一档只发提醒、历史一个字不动，
     * 那时说这句话就是骗模型。与 `attachContextCompaction` 的装配条件逐字同义。
     */
    [CONTEXT_PROMPT_FLAG]:
      (extensions[CONTEXT_CONFIG_KEY] as { readonly mode?: string } | undefined)?.mode === 'auto',
  };
}

/**
 * 执行体注册表与六个插件的装配，**一次产出两样**。
 *
 * 合成一个函数不是为了少写一行：注册表要进 `WorkConfig.executors`（派给成员或后台
 * 作业的项靠它才真的跑起来、被级联收尾时才真的被掐掉），而那个键由下面这个函数产出。
 * 分两处的话，"造了注册表却没接进配置"是一次**静默停摆**——项进了进行中，没人跑它。
 */
export async function runWiringOf(
  input: WorkRuntimeInput & { readonly profile: ModelProfile; readonly ask: InputResponder },
): Promise<{ readonly workRuntime: WorkRuntime; readonly wiring: Partial<AgentConfig> }> {
  const workRuntime = workRuntimeFor(input);
  const wiringInput: WiringInput = {
    host: input.host,
    workspace: input.workspace,
    profile: input.profile,
    sessionId: input.submit.sessionId,
    executors: workRuntime.registry,
    ask: input.ask,
    signal: input.run.signal,
  };
  const facts = await wiringFactsOf(wiringInput);
  const proposalDir = `${input.workspace.scope.paths.memory}/proposals`;
  const persistence = memoryFor(input.run, input.host.process, proposalDir);
  let activeConfig: AgentConfig | undefined;
  const proposalRuntime = createMemoryProposalWorkRuntime({
    store: () => (activeConfig === undefined ? undefined : workStoreFor(input.run, activeConfig)),
    registry: workRuntime.registry,
    organizer: facts.work ? facts.memoryOrganizer : undefined,
    proposals: persistence.proposals,
    lifecycleId: input.host.lifecycleId,
    executions: input.host.memoryProposalExecutions,
    coordinator: persistence.coordinator,
    coordinationKey: proposalDir,
    onProblem: (message) => {
      input.host.emitFrame(
        input.submit.sessionId,
        input.journal.event({
          type: 'notice',
          level: 'warn',
          code: 'MEMORY_ORGANIZER',
          message,
        }),
      );
    },
  });
  const memory: MemoryConfig = {
    repository: persistence.repository,
    coordinator: persistence.coordinator,
    ...(input.profile.contextWindow === undefined
      ? {}
      : { contextWindowTokens: input.profile.contextWindow }),
    ...(facts.memoryEmbedding === undefined ? {} : { embedding: facts.memoryEmbedding }),
    ...(proposalRuntime.organizerEnabled ? { proposalScheduler: proposalRuntime.scheduler } : {}),
  };
  const wiring = withMemoryProposalRecovery(
    await pluginWiringOf(wiringInput, facts, memory),
    proposalRuntime,
  );
  const coordinated: WorkRuntime = {
    registry: workRuntime.registry,
    ready(agent, config) {
      activeConfig = config;
      return workRuntime.ready(agent, config);
    },
  };
  return { workRuntime: coordinated, wiring };
}

async function pluginWiringOf(
  input: WiringInput,
  suppliedFacts?: WiringFacts,
  memory: MemoryConfig = {},
): Promise<Partial<AgentConfig>> {
  const facts = suppliedFacts ?? (await wiringFactsOf(input));
  const extensions = extensionsOf(input, facts, memory);
  /*
   * **递进去的是两个数，不是两份名单。**
   *
   * 这里从前算的是 `expertCatalogOf` / `skillCatalogOf` 的整份输出，然后整份进系统
   * 提示词——实测专家那份 7,762 字符、技能那份 2,287 字符，两份加起来占整份系统提示词
   * 的六成以上，而它们**每一轮请求都发**。判据是：**提示词里只留「不知道就会做错事」
   * 的策略，「有什么可用」一律改成按需检索。** 名单改由工具按需取
   * （`subagent_experts`、以及不给 `name` 的 `Skill`）。
   *
   * 留下报数是因为撤名单唯一真正的代价是"模型压根不去查"：一句不带数量、不带入口的
   * 指针等于没有。两个数都从**这次真正装上的那份来源**数——专家那份是工作区级的资产
   * （插件不认识工作区），技能那份是三层叠加后与 `skillToolExtension()` 同一个对象。
   *
   * 漏递它**不响**：那一节照常渲染，那一格被插件那句兜底话顶掉。
   */
  const expertCount = (await facts.experts.list()).length;
  const skillCount = (await facts.skills.list()).length;
  /*
   * **三方插件那一批标志**。与上面那两问走同一个 `state.full` 承诺，因此这一行不多
   * 起一遍 `import()`、也不多问一次授信。
   */
  const pluginFlags = await kernelPluginPromptFlagsOf(input.host);
  return {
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
    toolExtensions: [
      ...(facts.work ? [workToolExtension()] : []),
      ...(facts.workflow
        ? [
            workflowToolExtension({
              source: createNodeWorkflowSource({ dir: input.workspace.scope.paths.workflows }),
            }),
          ]
        : []),
      /*
       * **不按 `facts.teamAdmin` 再判一次**：这一支本来就是配置驱动的
       * （`teamConfigOf` / `teamAdminConfigOf` 读不到键就一个工具都不交），
       * 而两处判定必然漂移。开关只在 `extensionsOf` 那一处兑现。
       */
      teamToolExtension(),
      memoryToolExtension(memory),
      /*
       * 产物四件套。**必须与上面那个配置键同进同出**：只给键不给贡献，得到的是
       * 一段"教它用 `artifact_publish`"却没有那个工具的提示词，而且**不响**。
       */
      artifactToolExtension(),
      /*
       * `Skill`。**必须与上面那个配置键同进同出**：只给键不给贡献，得到的是一段
       * "先看清单、再用 `Skill` 取正文"却没有那个工具的提示词，而且**不响**。
       */
      skillToolExtension(),
      /*
       * 溢出内容的回读（`blob_read`）。跟着溢出策略走，而溢出**默认装上**——
       * 不装的话一次 `yes` 就能把上下文撑爆。本宿主不给 `SPILL_CONFIG_KEY`，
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
       * 外观四件套。**必须与上面那个配置键同进同出**：只给键不给贡献，得到的是一段
       * 教它用 `theme_apply` 却没有那个工具的提示词，而且**不响**。
       *
       * 这里不再判一次「这一块开没开」：插件那一侧拿不到配置就返回空表，
       * 两处判定必然漂移。开关只在 `extensionsOf` 那一处兑现。
       */
      appThemeToolExtension(),
      /*
       * 知识库那几件。**必须与上面那个配置键、以及下面那一组标志同进同出**：
       * 三样里少任何一样都不响，而少的是哪一样决定了症状——
       * 少工具，模型读着一段教它维护知识库的说明却一件都调不了；
       * 少标志，`assemblePrompt` 对 `when: …` 抛 `UNKNOWN_FLAG`，整份提示词装不出来。
       *
       * **配置显式递进去**（不像别的块那样让插件自己去配置口袋里取）：那个包的
       * 导出面就是这么定的（`wikiToolExtension(config)`），而这一份配置正是
       * `facts.wiki` 那个对象——与上面那个键同一个引用，不可能分岔。
       */
      ...(facts.wiki === undefined ? [] : [wikiToolExtension(facts.wiki)]),
      /*
       * **内核级插件排在最后**：它们与 core 同权限，但排序是一句关于"谁先占住这个
       * 名字"的话——把三方贡献排在内置之前，一个装了插件的机器上 `Bash` 可以被
       * 悄悄换掉，而工具表里看不出任何异样。
       *
       * 这一行是这条链在桌面宿主上的**唯一**落点：`bootKernelPlugins` 与它下面
       * 那整条授信链此前在 core 里完整、有用例、有导出，而两个组合根一个都没调用
       * 它——于是放进 `<home>/plugins/` 的包没有任何宿主会加载它。
       */
      ...(await kernelPluginToolsOf(input.host)),
    ],
    /*
     * **派生运行那一层的三条**。它们此前是 core 的 `BUILTIN_AGENT_EXTENSIONS`，
     * 顺序逐字照搬（收孤儿 → 子代理面 → 成员名册）：三条今天在工具表上不重叠、
     * 在收场上都只是 `await`，但把顺序写下来比让它随 import 漂移强。
     */
    agentExtensions: [workAgentExtension(), subagentAgentExtension(), teamAgentExtension()],
    extensions,
    promptContext: {
      flags: promptFlagsOf(facts, extensions, pluginFlags),
      /**
       * 团章三样 + 专家清单 + 技能清单。**核心闭集里已经没有它们了**，
       * 重名闸保证不会被兜底值压掉。
       */
      vars: {
        ...subagentPromptVars(expertCount),
        ...teamPromptVarsOf({ extensions }),
        ...skillPromptVars(skillCount),
      },
    },
  };
}

/**
 * 这一轮带着谁，以及那个人的正文。
 *
 * 两件事一次答完（见 {@link SummonFacts}）。`persona` 只有召唤到一个**专家包**时才有
 * ——`TEAM.md` 那一路今天没有主理人正文（`topos-expert-market` 已知口子 ⑭：同一个
 * 团队在本仓有两份并行表示，各有对方没有的一半）。
 *
 * **召唤了一个包却对不上号时不静默**：`summon.select` 已经拒过一次不存在的 id，
 * 走到这里还对不上只可能是那个包在两次之间被卸了。安静地退回宿主人格的现象是
 * 「界面上挂着那枚芯片，模型收到的却是 Topos」——正是这条链最要防的那一类。
 */
async function summonOf(
  input: WiringInput,
  packages: readonly LoadedExpertPackage[],
): Promise<SummonFacts> {
  const ref = await readSessionSummon(input.workspace, input.sessionId, input.host.env);
  const found = summonedPackageOf(packages, ref);
  if (ref?.kind === 'expert' && found === undefined) {
    throw new HostError(
      'SUMMON_NOT_FOUND',
      /*
       * **下一步要指向能救这条会话的那个动作。**
       *
       * 此前第一顺位写的是「请在『专家』中改选一位」——顶层导航里没有叫「专家」的
       * 地方（它是「插件」下的一个页签），而那一页上的召唤走的是 `onSummonTask`：
       * 它**新建一条任务**，救不了用户手上这条已经坏掉的会话。真正能改这条会话的
       * 是输入框 `+` 里那一档（`SummonPicker.tsx` 的「取消召唤」）。
       */
      `本会话已召唤专家 ${ref.id}，但该专家已不在本机上，因此无法继续。` +
        '它多半来自一个已被移除的插件。' +
        '请在输入框的「+ → 专家」中点「取消召唤」，本会话即可继续；' +
        '若仍要用这位专家，请重新装回提供它的那个插件。',
    );
  }
  return { ref, persona: found?.roster.lead };
}

/**
 * 这一轮带着哪个团队。
 *
 * **带着谁是会话级的**（`session-team.ts`）。环境变量退居初始值：它是进程级的，
 * 一台机器上跑着的所有会话会一起换团队，而桌面端没有任何界面碰得到它。
 *
 * ## 团章取不到时**分两种情况**，这是本函数唯一的分支
 *
 * 专家包里的团（`expertType: team`）今天在 `teamSourceOf` 里没有对应物：它有主理人
 * 与成员的正文，没有团章、黑板与编排权（`topos-expert-market` 已知口子 ⑭ 记的正是
 * 这两份并行表示）。对它抛 `TEAM_NOT_FOUND` 是错的——它明明召唤成功了，人格也换上了。
 *
 * 于是判据是「**这次召唤有没有被别的东西满足**」：`persona` 有值即那半件事已经成了，
 * 团章那一半今天没有，安静地不装是如实的降级；`persona` 也没有才是真的查无此团。
 *
 * **这条分支是向前兼容的**：格式统一之后 `teamSourceOf` 若开始把专家包的团也吐出来，
 * `text` 不再是 `null`，两半会一起装上，本函数一个字都不用改。
 */
async function teamRuntimeOf(
  input: WiringInput,
  summon: SummonFacts,
  /**
   * 校验成员身份用的那份来源。**必须是这次真正装上的那一个**（含插件贡献的），
   * 否则一个成员写着插件带来的专家名时会被判成"没有这个专家"，而它明明在。
   */
  experts: ExpertSource,
  /** 这次交给成员的全部额外可写根，由装配点算好（见 `ensureDerivedWritableRoots`）。 */
  derivedWritableRoots: readonly string[] | undefined,
): Promise<TeamRuntimeConfig | undefined> {
  if (summon.ref?.kind !== 'team') {
    return undefined;
  }
  const { host, workspace } = input;
  const teamName = summon.ref.id;
  const teams = teamSourceOf(workspace);
  /*
   * **来源现在吐 `TeamConfig`，不吐 `TEAM.md` 原文**（`plugin-team` 的 `TeamSource`）。
   * 随仓预制的团队住在专家包里，它的团章是主理人的正文，而那份正文装不进 `TEAM.md`
   * ——硬编一份文本表示就是把「同一个团队两份表示」又造回来（口子 ⑭）。
   * 于是这里少一步 `parseTeamConfig`：怎么读出来是来源自己的事。
   */
  const config = await teams.load(teamName);
  if (config === null) {
    if (summon.persona !== undefined) {
      return undefined;
    }
    const available = await teams.list();
    throw new HostError('TEAM_NOT_FOUND', teamNotFoundMessage(teamName, available));
  }
  /*
   * 成员引用了不存在的专家绝不能静默通过：召集出来的团队会少一个人，而少的那个人
   * 负责的活会安静地没人干。
   *
   * **不查团长**（`assertTeamMembersExist` 而不是 `assertTeamExpertsExist`）：专家团包
   * 的团长是被召唤的那一位，`dispatchableOf` 刻意不把他放进 `ExpertSource`，拿他去查
   * 必然查不到。完整那一条留给 `team_create`，理由整段写在那个函数上。
   */
  assertTeamMembersExist(config, await experts.list());
  return {
    actor: { team: teamName, role: 'leader' },
    config,
    /*
     * **成员执行体按名取专家用的就是这一份**（`TeamRuntimeConfig.experts`）。
     * 交下去而不是让它自己去 `workspace.experts` 取：那一层不含插件与专家包贡献的
     * 成员，于是「这个成员存不存在」在一次运行里会有两个答案——上面那句
     * `assertTeamMembersExist` 放行、派活那一刻却报「没有这个专家」。
     */
    experts,
    // 在飞成员名册的**池子**：成员的中止信号由它给，不由本次运行给。
    members: host.members,
    /*
     * **只读的成员也要交得出产出**（整段理由在 `MemberStarterOptions.extraWritableRoots` 上）。
     * 与子代理那一侧共用 `facts.derivedWritableRoots`——**同一次装配算一次**，各算各的
     * 那天两种派生运行会拿到不同的落点，而不一致没有任何一处会报错。
     */
    extraWritableRoots: derivedWritableRoots,
  };
}

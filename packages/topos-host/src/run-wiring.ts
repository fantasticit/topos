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
  expertCatalogOf,
  expertsWithPlugins,
  resolveWithinWorkspace,
  visionPortOf,
  type AgentConfig,
  type ExpertSource,
  type InputResponder,
  type WorkspaceContext,
} from '@topos/core';
import {
  APP_THEME_CONFIG_KEY,
  MAX_HERO_BYTES,
  appThemePromptFlags,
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
  type ContextConfig,
} from '@topos/plugin-context';
import { MEMORY_CONFIG_KEY, MEMORY_PROMPT_FLAG, memoryToolExtension } from '@topos/plugin-memory';
import {
  SKILL_CONFIG_KEY,
  skillCatalogOf,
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
  assertTeamExpertsExist,
  parseTeamConfig,
  teamAgentExtension,
  teamPromptFlags,
  teamPromptVarsOf,
  teamToolExtension,
  teamWorkContribution,
  type TeamRuntimeConfig,
} from '@topos/plugin-team';
import {
  APPROVAL_PROMPT_FLAG,
  WORK_CONFIG_KEY,
  WORK_PROMPT_FLAG,
  workAgentExtension,
  workToolExtension,
  type WorkConfig,
  type WorkExecutorRegistry,
} from '@topos/plugin-work';
import {
  VISION_CONFIG_KEY,
  mediaTypeOf,
  visionPromptFlags,
  visionToolExtension,
} from '@topos/plugin-vision';
import { WORKFLOW_PROMPT_FLAG, workflowToolExtension } from '@topos/plugin-workflow';
import { createNodeWorkflowSource } from '@topos/plugin-workflow/node';

import { readDisabledCapabilities } from './capability-state.js';
import { autoCompactEnabled, readDesktopConfig, writeDesktopConfig } from './desktop-config.js';
import { readModelDoc } from './model-doc.js';
import {
  kernelExpertPackagesOf,
  kernelPluginExpertsOf,
  kernelPluginToolsOf,
} from './kernel-plugins.js';
import { expertSkillContributionsOf } from './expert-package-skills.js';
import { HostError } from './errors.js';
import { capabilityEnabledSet, type ToposHost } from './host.js';
import { readSessionTeam, writeSessionTeam } from './session-team.js';
import { teamSourceOf } from './team-source.js';
import type { ModelProfile } from './types.js';
import { workRuntimeFor, type WorkRuntimeInput } from './work-runtime.js';
import type { WorkRuntime } from './work-executors.js';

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
 * ## 为什么是 128K 而不是别的数
 *
 * 判据是**猜低比猜高安全**——这个数只驱动提醒（见下），猜低的代价是提醒来得早
 * （一条带着"这是猜的"的提醒），猜高的代价是提醒根本不来，与今天一模一样。
 *
 * 128K 是当下**托管兼容端点的下界而非中位数**：Llama 3.3、Qwen2.5-Coder 一档就是
 * 128K，DeepSeek 与 Qwen 的新版本、Claude、GPT 系全都在它之上（多数远在其上）。
 * 取下界因此在绝大多数机器上是低估，方向正确。
 *
 * **它对本地端点仍然偏高**：Ollama 一类的 `num_ctx` 缺省只有几千 token，那种部署上
 * 这条提醒会来得太晚。这是一个已知的、说得出口的缺口——它的正解是把窗口填进档案，
 * 而那条附注说的正是这句话。
 */
export const ASSUMED_CONTEXT_WINDOW = 131_072;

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
export function contextConfigOf(
  host: ToposHost,
  profile: ModelProfile,
): Readonly<Record<string, ContextConfig>> {
  const declared = profile.contextWindow;
  const known = declared !== undefined && Number.isInteger(declared) && declared > 0;
  return {
    [CONTEXT_CONFIG_KEY]: {
      limitTokens: known ? (declared as number) : ASSUMED_CONTEXT_WINDOW,
      limitSource: known ? 'configured' : 'assumed',
      /*
       * **`known &&` 这一段是那条裁决本身，不是短路省一次读盘**：猜出来的上限
       * 一律 `notify`，用户那个开关只在上限真的知道时才说得上话。写成只判后者，
       * 现象是用户的对话被一个猜出来的数折叠，而转录里那条 `compacted` 说得出
       * "压了"、说不出"照着一个假数压的"。
       *
       * 读盘那一句**每次装配读一次**，与能力块那份用户偏好同一条纪律：本轮的策略
       * 在 `createAgent` 那一刻定死，用户中途关掉它影响的是下一轮。
       */
      mode: known && autoCompactEnabled(readDesktopConfig(host.process.home)) ? 'auto' : 'notify',
      // 压缩锁据它分辨"另一个实例正在压"与"上一个实例死了没收场"，因此必须是
      // 一个进程/一次运行时实例一个。宿主已经有这么一份，工作项与子代理用的也是它。
      lifecycleId: host.lifecycleId,
    },
  };
}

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
   * 视觉端口。**没指定"给看图用的那个模型档案"就是 `undefined`**，整块不装。
   *
   * 它**刻意不进 `CAPABILITY_BLOCKS`**：那张表管的是「缺省全开、用户可以关掉」的能力块，
   * 而视觉的缺省是**关**，开关早就在设置 → 模型那一屏上（指定/取消指定视觉档案）。
   * 再给一个开关，就有了两个都能让 `image_describe` 消失的地方，而界面上没有任何一处
   * 说得出这次是哪一个在起作用。
   */
  readonly vision: ReturnType<typeof visionPortOf>;
  /**
   * 桌面外观这一块装不装。
   *
   * **它进了 `CAPABILITY_BLOCKS`**（与 `@topos/plugin-vision` 刻意不进相反），
   * 理由写在那张表上：视觉的开关早就在「设置 → 模型」那一屏，再给一个就有了两个
   * 都能让 `image_describe` 消失的地方；而外观在本轮之前**只有一个环境变量**
   * （`TOPOS_DESKTOP_THEME`），也就是说桌面客户端的用户事实上关不掉它——他不会去
   * 设环境变量。`capabilityStatesOf` 的优先级（钉死 > 环境变量 > 用户偏好 > 缺省开）
   * 正是为这种「部署方拨过就锁死、没拨过用户说了算」设计的，界面上还说得出 `lockedBy`。
   */
  readonly appTheme: boolean;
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
   * **自带技能跟着主人走**（第 5 步）。「这一段带着谁」读的是会话上那一个字段
   * （`session-team.ts`）——第 8 步的裁决正是「召唤与团队互斥，落在同一个字段上」，
   * 因此这里读它不是占位，而是那个字段此刻的全部含义。
   *
   * 没召唤 / 召唤的那位不带技能时，`skillsFollowingSummon` **原样返回**入参那个
   * 来源：这台机器上的行为与这条改动之前逐字相同。
   */
  const summoned = await readSessionTeam(input.workspace, input.sessionId, input.host.env);
  return {
    experts,
    skills: skillsFollowingSummon(
      workspaceSkillSource(input.workspace),
      expertSkillContributionsOf(await kernelExpertPackagesOf(input.host)),
      summoned,
    ),
    work: enabled.has('work'),
    workflow: enabled.has('workflow'),
    subagent: enabled.has('subagent'),
    /*
     * 团队还多一层：块开着**且**这次会话真的点了名。关掉这一块时连管理面
     * （`team_create` / `expert_create`）也不装——只关黑板、留着管理面的话，
     * 用户会得到一个"召集得出团队、但它一个字都写不进黑板"的组合。
     */
    team: enabled.has('team')
      ? await teamOf(input.host, input.workspace, input.sessionId, experts)
      : undefined,
    teamAdmin: enabled.has('team'),
    /*
     * 视觉的凭据与端点来自**用户单独指定的那两格模型档案**（`config.json` 的
     * `models.visionId` 与 `models.imageGenId`，两个宿主共读同一份）。端口由 core 造，
     * 因为命令行那边要的是逐字相同的一份——同一件事两份实现然后漂移，是本仓反复吃亏
     * 的形态。**两格各配各的**：能识图的模型一般也能生图不成立，端口按哪一格配了
     * 决定有哪个方法，插件再按方法决定装哪件工具。
     *
     * **中止信号在这里闭进去**：工具面拿不到它（`ToolContext` 上没有），不给的后果是
     * 用户按下停止之后，一次生图仍要跑完几十秒。
     *
     * **每次装配读一次**，与能力块那份盘上偏好同一条纪律：本轮的工具表在
     * `createAgent` 那一刻定死，用户中途在设置里换档案影响的是下一轮。
     *
     * **这一块现在还多一道能力块开关**（`vision` 进了 `CAPABILITY_BLOCKS`）。两个
     * 开关的分工在那张表上写着：这一道答"许不许用"，模型档案那一格答"用哪个模型"。
     * 关掉即整块不装——端口造出来也没人接，索性连读都不读。
     */
    vision: enabled.has('vision')
      ? visionPortOf(await readModelDoc(input.host.process.docs), { signal: input.signal })
      : undefined,
    appTheme: enabled.has('app-theme'),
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
function extensionsOf(input: WiringInput, facts: WiringFacts): Record<string, unknown> {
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
            lifecycleId: host.lifecycleId,
            newId: () => randomUUID(),
            // 子代理吃同一份预算：它半路撞上限同样是"停在原地"，
            // 而父代理拿回的会是一份没做完却看着像结论的东西。
            maxTurns: DEFAULT_TURN_BUDGET,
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
            select: (name: string) => writeSessionTeam(workspace, sessionId, name),
          },
        }
      : {}),
    /*
     * **记忆没有开关**：桌面客户端的用户期待"上次说过的事这次还记得"，那是这个
     * 宿主的产品形态本身，不是一个可选项。
     */
    [MEMORY_CONFIG_KEY]: {},
    /*
     * **交付面无条件装上**，与从前那个"缺省为真"的 `artifactTools` 逐字同义：
     * 桌面客户端的产出卡片、资料库面板与 `library.*` 那几条 RPC 全都建立在它上面，
     * 关掉它等于把这个宿主的一半界面变成空的。空配置即取插件自己的缺省（`out/`、
     * 缺省保留策略）——宿主不替它决定。
     */
    [ARTIFACT_CONFIG_KEY]: {},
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
     * **视觉：给了端口才装**。端口就是那个开关——`@topos/plugin-vision` 按端口上有哪几个
     * 方法决定装哪几件工具，提示词标志读的也是同一个端口，因此工具面与提示词面不可能分岔。
     *
     * 端口上有哪几个方法，由用户在设置 → 模型里指定了哪几格决定（`visionId` /
     * `imageGenId`）。只配了看图的机器上就只有 `image_describe`，提示词里也只有那一节；
     * 两格都没配即整块不装。**不拿看图那个档案去顶生图**——那得到的是一件问了必然
     * 失败的 `image_generate`，而模型会反复重试直到把步数耗光。
     */
    ...(facts.vision === undefined ? {} : { [VISION_CONFIG_KEY]: { port: facts.vision } }),
    /*
     * **桌面外观：这一块开着才装**。它此前是宿主的 `extraTools` 里两个互斥分支中的
     * 一个——而 `extraTools` 是一个字段，后写的把前一个整个盖掉，本文件真的为它栽过
     * 一次。现在它是 `@topos/plugin-app-theme` 的工具贡献，走 `toolExtensions`（数组）。
     */
    ...(facts.appTheme ? { [APP_THEME_CONFIG_KEY]: appThemeConfig(input) } : {}),
    ...contextConfigOf(host, input.profile),
  };
}

/** 提示词标志：**每一条都由拥有它的那个包翻译**，这里只负责并起来。 */
function promptFlagsOf(
  facts: WiringFacts,
  extensions: Record<string, unknown>,
): Record<string, boolean> {
  return {
    [WORKFLOW_PROMPT_FLAG]: facts.workflow,
    [MEMORY_PROMPT_FLAG]: true,
    ...subagentPromptFlags({ extensions }),
    ...teamPromptFlags({ extensions }),
    ...artifactPromptFlags({ extensions }),
    ...skillPromptFlags({ extensions }),
    /*
     * 视觉两节各一个标志，两条都从**同一个端口**算（`visionPromptFlags`）——
     * 只配了看图的机器拿不到一段教它用 `image_generate` 的提示词。
     */
    ...visionPromptFlags({ extensions }),
    /*
     * 外观那一节。**从同一份配置算**（`appThemePromptFlags` 读的就是上面那个键），
     * 因此提示词面与工具面不可能分岔——关掉这一块的机器上，模型既没有那四件工具，
     * 也读不到一段教它换主题的话。
     */
    ...appThemePromptFlags({ extensions }),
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
  const wiring = await pluginWiringOf({
    host: input.host,
    workspace: input.workspace,
    profile: input.profile,
    sessionId: input.submit.sessionId,
    executors: workRuntime.registry,
    ask: input.ask,
    signal: input.run.signal,
  });
  return { workRuntime, wiring };
}

async function pluginWiringOf(input: WiringInput): Promise<Partial<AgentConfig>> {
  const facts = await wiringFactsOf(input);
  const extensions = extensionsOf(input, facts);
  /*
   * **专家清单在这里算，然后经 `promptContext.vars` 递给子代理那一节。**
   *
   * 它此前是 core 闭集里的一个变量（`promptVarsOf` 产出），而唯一插值到它的
   * `66-subagent.md` 随子代理外置走了——闭集的判据是"core 自己 `prompts/` 里插值到的
   * 那些"，节走了变量就得跟着走。清单本身仍由 core 的 `expertCatalogOf` 从工作区级的
   * 专家来源算：那是工作区的资产，插件不认识工作区。
   */
  const expertCatalog = await expertCatalogOf(facts.experts);
  /*
   * **技能清单同理**：`56-skills.md` 是 `{{skillCatalog}}` 唯一的插值处，节随
   * `@topos/plugin-skill` 走了，变量也跟着走。取的是**三层叠加的那一份**——
   * 与 `skillToolExtension()` 这次真正装上的来源是同一个对象（插件按工作区记一份）。
   *
   * 漏递它**不响**：那一节照常渲染，清单被插件那句兜底话顶掉，模型于是
   * "知道有技能这回事，但一个名字都看不到"。
   */
  const skillCatalog = await skillCatalogOf(facts.skills);
  return {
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
      memoryToolExtension(),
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
       * 视觉两件套。**必须与上面那个配置键同进同出**：只给键不给贡献，得到的是一段
       * 教它用 `image_describe` 却没有那个工具的提示词，而且**不响**。
       *
       * 这里不再判一次"配没配视觉"：插件那一侧拿不到端口就返回空表，两处判定必然漂移。
       */
      visionToolExtension(),
      /*
       * 外观四件套。**必须与上面那个配置键同进同出**：只给键不给贡献，得到的是一段
       * 教它用 `theme_apply` 却没有那个工具的提示词，而且**不响**。
       *
       * 这里不再判一次「这一块开没开」：插件那一侧拿不到配置就返回空表，
       * 两处判定必然漂移。开关只在 `extensionsOf` 那一处兑现。
       */
      appThemeToolExtension(),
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
      flags: promptFlagsOf(facts, extensions),
      /**
       * 团章三样 + 专家清单 + 技能清单。**核心闭集里已经没有它们了**，
       * 重名闸保证不会被兜底值压掉。
       */
      vars: {
        ...subagentPromptVars(expertCatalog),
        ...teamPromptVarsOf({ extensions }),
        ...skillPromptVars(skillCatalog),
      },
    },
  };
}

/**
 * 这一轮带着哪个团队。
 *
 * **带哪个团队是会话级的**（`session-team.ts`）。环境变量退居初始值：它是进程级的，
 * 一台机器上跑着的所有会话会一起换团队，而桌面端没有任何界面碰得到它。
 */
async function teamOf(
  host: ToposHost,
  workspace: WorkspaceContext,
  sessionId: string,
  /**
   * 校验成员身份用的那份来源。**必须是这次真正装上的那一个**（含插件贡献的），
   * 否则一个成员写着插件带来的专家名时会被判成"没有这个专家"，而它明明在。
   */
  experts: ExpertSource,
): Promise<TeamRuntimeConfig | undefined> {
  const teamName = await readSessionTeam(workspace, sessionId, host.env);
  if (teamName === undefined || teamName === '') {
    return undefined;
  }
  const teams = teamSourceOf(workspace);
  const text = await teams.load(teamName);
  if (text === null) {
    const available = await teams.list();
    throw new HostError(
      'TEAM_NOT_FOUND',
      `没有名为 ${teamName} 的团队。${
        available.length === 0
          ? '这个工作区里一个团队都没有登记。'
          : `已登记的是：${available.join(' / ')}。`
      }`,
    );
  }
  const config = parseTeamConfig(text, teamName);
  // 引用了不存在的专家绝不能静默通过：召集出来的团队会少一个人，
  // 而少的那个人负责的活会安静地没人干。
  assertTeamExpertsExist(config, await experts.list());
  return {
    actor: { team: teamName, role: 'leader' },
    config,
    // 在飞成员名册的**池子**：成员的中止信号由它给，不由本次运行给。
    members: host.members,
  };
}
